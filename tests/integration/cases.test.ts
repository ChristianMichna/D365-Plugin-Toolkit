/** The test cases of the user, run by an AI. The window saves them (tests/ui/cases.test.tsx). */
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { correct } from "../../src/adapters/fake/demoWorld";
import { changeCases, type TestCase } from "../../src/core/cases";
import type { Outcome } from "../../src/core/outcome";
import type { LocalStore } from "../../src/core/ports";
import type { RawRecording } from "../../src/core/recording";
import { connect, disconnect, errorOf, resultOf, toDisk } from "../support/agent";

const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const CONTOSO = { id: "contoso", address: "https://contoso.example", name: "Contoso", stage: "Dev" };

const approve = (name: string, value: string, expected: TestCase["expected"] = null): TestCase => ({
    id: name,
    name,
    of: { id: "con_ApproveOpportunity", className: "Contoso.Sales.ApproveOpportunity", step: null },
    inputs: [{ name: "Target", type: "EntityReference", table: "opportunity", value }],
    record: null,
    expected,
});
const task = (subject: string) => ({
    name: "Create task",
    type: null,
    text: `task\n  regardingobjectid: opportunity ${SERVICE}\n  subject: "${subject}"`,
});
const twoSteps = {
    error: null,
    values: [{ name: "ApprovalCount", type: "int", text: "2" }],
    calls: [task("Approval 2: Service contract"), task("Approval 1: Service contract")],
};

const save = (store: LocalStore, cases: TestCase[]) => changeCases(store, CONTOSO, "Contoso.Sales", () => cases);

afterEach(disconnect);

test("tells which cases come out as expected, before and after a correction", async () => {
    const { world, localStore } = connect();
    await save(localStore, [
        approve("over the limit", SERVICE, twoSteps),
        approve("no revenue", FRAMEWORK),
        { ...approve("gone", SERVICE), of: { id: "con_Old", className: "Contoso.Sales.Old", step: null } },
    ]);
    expect(await resultOf({ action: "test" })).toMatchObject({
        project: "Contoso.Sales",
        asExpected: 1,
        otherResult: 1,
        notRun: 1,
        cases: [
            { case: "over the limit", target: "con_ApproveOpportunity", run: 1, result: "asExpected" },
            {
                case: "no revenue",
                run: 2,
                result: "otherResult",
                differences: [{ expected: "no error", got: expect.stringContaining("Object reference") as string }],
                errorAt: { line: 16 },
            },
            { case: "gone", result: "notRun", why: expect.stringContaining("not there any more") as string },
        ],
    });
    expect(world.asked).toEqual(world.asked.map(() => expect.objectContaining({ keep: false }) as unknown));

    correct(world);
    toDisk(world);
    expect(await resultOf({ action: "test" })).toMatchObject({ asExpected: 2, otherResult: 0 });
    // The runs of the cases can be read and compared like all others.
    expect(await resultOf({ action: "compare" })).toMatchObject({ before: { run: 2, outcome: "failed" }, after: { run: 4, outcome: "completed" } });
});

test("shows what is different from the expected result", async () => {
    const { localStore } = connect();
    const expected = {
        error: null,
        // An OptionSetValue has the same text as a number.
        values: [
            { name: "ApprovalCount", type: "OptionSetValue", text: "2" },
            { name: "Approver", type: "string", text: '"Anna"' },
        ],
        calls: [task("Approval 1: Service contract"), task("Approval 2: Somebody else")],
    };
    await save(localStore, [approve("over the limit", SERVICE, expected), approve("another", SERVICE)]);
    expect(await resultOf({ action: "test", target: "over the limit" })).toMatchObject({
        asExpected: 0,
        cases: [
            {
                differences: [
                    { value: "ApprovalCount", type: { expected: "OptionSetValue", got: "int" } },
                    { value: "Approver", expected: '"Anna"', got: "(missing)" },
                    {
                        call: "Create task",
                        expected: expect.stringContaining("Approval 2: Somebody else") as string,
                        got: expect.stringContaining("Approval 2: Service contract") as string,
                    },
                ],
            },
        ],
    });
    expect(await errorOf({ action: "test", target: "none" })).toMatch(/over the limit, another/);
});

test("says when the recording leaves out what the code writes", async () => {
    const { world, localStore } = connect();
    for (const run of world.runs) run.recording = run.recording.replaceAll('"Create","task"', '"ExecuteMultiple",null');
    const calls = twoSteps.calls.map((call) => ({ ...call, name: "ExecuteMultiple" }));
    await save(localStore, [approve("over the limit", SERVICE, { ...twoSteps, calls })]);
    expect(await resultOf({ action: "test" })).toMatchObject({
        cases: [{ result: "asExpected", warnings: [expect.stringContaining("ExecuteMultiple") as string] }],
    });
});

test("tells an upsert that creates a record from one that finds it, and new records from each other", async () => {
    const { world, localStore } = connect();
    /** Replaces what the calls have written, by the number of the call. */
    const writes = (...calls: Array<[message: string, table: string, request: string, answer: string]>) => {
        for (const run of world.runs.filter(({ className }) => className.endsWith("ApproveOpportunity"))) {
            const recording = JSON.parse(run.recording) as RawRecording;
            const events = recording.events.filter(([kind]) => kind !== "c");
            run.recording = JSON.stringify({ ...recording, events: [...events, ...calls.map((call) => ["c", 1, ...call, null, 1, 1])], error: null });
        }
    };
    const expectNow = async (calls: Outcome["calls"]) => {
        await save(localStore, [approve("case", SERVICE, { ...twoSteps, calls })]);
        return (await resultOf({ action: "test" })) as { cases: Array<{ result: string; warnings?: string[]; differences?: unknown[] }> };
    };
    const byKey = 'Target: account\n  name: "X"';
    const upsert = { name: "Upsert account", type: null, text: `${byKey}\nRecordCreated: false` };
    writes(["Upsert", "account", byKey, "RecordCreated: false"]);
    expect((await expectNow([upsert])).cases).toMatchObject([{ result: "asExpected", warnings: [expect.stringContaining("alternate keys") as string] }]);
    writes(["Upsert", "account", byKey, "RecordCreated: true"]);
    expect((await expectNow([upsert])).cases).toMatchObject([{ result: "otherResult" }]);

    // The order in which the code sets the columns says nothing, but which record gets which value does.
    const update = (one: string, other: string) => `Targets: [2]\n  account ${SERVICE}\n    ${one}\n    website: "w"\n  account ${FRAMEWORK}\n    ${other}`;
    const both = { name: "UpdateMultiple account", type: null, text: update('name: "A"', 'name: "B"') };
    writes(["UpdateMultiple", "account", update('website: "w"\n    name: "A"', 'name: "B"').replace('\n    website: "w"\n  account', "\n  account"), ""]);
    expect((await expectNow([both])).cases).toMatchObject([{ result: "asExpected" }]);
    writes(["UpdateMultiple", "account", update('name: "B"', 'name: "A"'), ""]);
    expect((await expectNow([both])).cases).toMatchObject([{ result: "otherResult" }]);

    // Neither a choice of several values nor a text over several lines lacks anything, and the lines of a text have an order.
    const note = (text: string) => `account ${SERVICE}\n  choices: [2]\n    1\n    2\n  description: "${text}"\n  name: "A"`;
    const written = { name: "Update account", type: null, text: note("Offer\nCustomer: A\nAmount: 5\nThanks") };
    writes(["Update", "account", written.text, ""]);
    const [same] = (await expectNow([written])).cases;
    expect(same).toMatchObject({ result: "asExpected" });
    expect(same).not.toHaveProperty("warnings");
    writes(["Update", "account", note("Offer\nAmount: 5\nCustomer: A\nThanks"), ""]);
    expect((await expectNow([written])).cases).toMatchObject([{ result: "otherResult" }]);

    // A text can begin with an empty line.
    const [begun, renamed] = ['  description: "\nHello world\nB: 1"', '  name: "A"'];
    writes(["Update", "account", `account ${SERVICE}\n${renamed}\n${begun}`, ""]);
    expect((await expectNow([{ ...written, text: `account ${SERVICE}\n${begun}\n${renamed}` }])).cases).toMatchObject([{ result: "asExpected" }]);

    // The mark for the rest of a long list belongs to none of its texts.
    const names = (columns: string) => `account ${SERVICE}\n${columns}`;
    const list = `  names: [21]\n${'    "x"\n'.repeat(20)}    …`;
    writes(["Update", "account", names(`${list}\n  name: "B"\n  city: "A"`), ""]);
    expect((await expectNow([{ ...written, text: names(`  city: "A"\n  name: "B"\n${list}`) }])).cases).toMatchObject([{ result: "asExpected" }]);

    const [plan, build] = ["c0a80001-0000-4000-8000-000000000000", "c0a80002-0000-4000-8000-000000000000"];
    const phase = (name: string, id: string) => ["Create", "phase", `phase\n  name: "${name}"`, id] as [string, string, string, string];
    const taskOf = (id: string) => ["Create", "task", `task\n  phase: phase ${id}`, "c0a80003-0000-4000-8000-000000000000"] as [string, string, string, string];
    const expected = [
        { name: "Create phase", type: null, text: 'phase\n  name: "Build"' },
        { name: "Create phase", type: null, text: 'phase\n  name: "Plan"' },
        { name: "Create task", type: null, text: 'task\n  phase: phase <new record: phase "Build">' },
    ];
    writes(phase("Plan", plan), phase("Build", build), taskOf(build));
    expect((await expectNow(expected)).cases).toMatchObject([{ result: "asExpected", expects: "result" }]);
    writes(phase("Plan", plan), phase("Build", build), taskOf(plan));
    expect((await expectNow(expected)).cases).toMatchObject([{ result: "otherResult", differences: [{ call: "Create task" }] }]);

    // A long request can end in the middle of the id of a new record.
    const cutOff = (id: string) => ["Create", "task", `task\n  subject: "A"\n  phase: phase ${id.slice(0, 20)}…`, ""] as [string, string, string, string];
    writes(phase("Plan", plan), phase("Build", build), cutOff(build));
    const cut = { name: "Create task", type: null, text: 'task\n  phase: phase <new record: phase "Build">…\n  subject: "A"' };
    expect((await expectNow([...expected.slice(0, 2), cut])).cases).toMatchObject([{ result: "asExpected" }]);
});

test("compares a record in an output whatever the order of its columns, and a text line by line", async () => {
    const { world, localStore } = connect();
    const resultFor = async (type: string, expected: string, got: string) => {
        for (const run of world.runs) {
            const recording = JSON.parse(run.recording) as RawRecording;
            run.recording = JSON.stringify({ ...recording, outputs: [{ name: "Deal", type, text: got }] });
        }
        await save(localStore, [approve("case", SERVICE, { ...twoSteps, values: [{ name: "Deal", type, text: expected }] })]);
        return ((await resultOf({ action: "test" })) as { cases: Array<{ result: string }> }).cases[0]?.result;
    };
    const deal = `opportunity ${SERVICE}`;
    // An early bound class has a name of its own.
    for (const type of ["Entity", "Opportunity"]) {
        expect(await resultFor(type, `${deal}\n  city: "B"\n  name: "A"`, `${deal}\n  name: "A"\n  city: "B"`)).toBe("asExpected");
        expect(await resultFor(type, `${deal}\n  city: "B"\n  name: "A"`, `${deal}\n  name: "B"\n  city: "A"`)).toBe("otherResult");
    }
    const [one, two] = ['\n  account\n    city: "B"\n    name: "A"', '\n  account\n    city: "D"\n    name: "C"'];
    expect(await resultFor("EntityCollection", `[2]${one}${two}`, `[2]\n  account\n    name: "A"\n    city: "B"${two}`)).toBe("asExpected");
    expect(await resultFor("EntityCollection", `[2]${one}${two}`, `[2]${two}${one}`)).toBe("otherResult");
    expect(await resultFor("string", '"He said "hi"\nA: 2\nB: 1\nC: 3"', '"He said "hi"\nB: 1\nA: 2\nC: 3"')).toBe("otherResult");
});

test("finds a target that was registered or named anew", async () => {
    const { world, localStore } = connect();
    const step = (stage: "PreValidation" | "PreOperation"): TestCase => ({
        id: stage,
        name: stage,
        of: { id: "old", className: "Contoso.Sales.WatchAccount", step: { message: "Update", table: "account", stage } },
        inputs: [{ name: "telephone1", type: "String", value: "040 7 7" }],
        record: { id: "6f1c2a40-0000-4000-8000-00000000acc0", name: "Contoso" },
        expected: null,
    });
    world.steps.push({ ...world.steps[0]!, sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e9", name: "Earlier", stage: 10 });
    const renamed = approve("renamed class", SERVICE);
    await save(localStore, [step("PreValidation"), step("PreOperation"), { ...renamed, of: { ...renamed.of, className: "Contoso.Old.Approve" } }]);
    expect(await resultOf({ action: "test" })).toMatchObject({
        asExpected: 3,
        cases: [{ target: "Earlier" }, { target: "Contoso.Sales.WatchAccount: Update of account" }, { target: "con_ApproveOpportunity" }],
    });
});

test("only real dates may be others", async () => {
    const { world, localStore } = connect();
    const subject = (text: string) => {
        for (const run of world.runs) run.recording = run.recording.replace(/Approval 1: [^"\\]*/g, `Approval 1: ${text}`);
    };
    const calls = [task("Approval 2: Service contract"), task("Approval 1: <date>, 0351-20-15-77")];
    await save(localStore, [approve("over the limit", SERVICE, { ...twoSteps, calls })]);
    subject("2027-01-08T10:00:00Z, 0351-20-15-77");
    expect(await resultOf({ action: "test" })).toMatchObject({ asExpected: 1 });
    subject("2027-01-09, 0351-20-15-78");
    expect(await resultOf({ action: "test" })).toMatchObject({ otherResult: 1 });
});

test("warns of results that come from old code", async () => {
    const { localStore, folder } = connect();
    await save(localStore, [approve("over the limit", SERVICE)]);
    const later = Date.now() / 1000 + 60;
    utimesSync(join(folder, "Sales", "PluginBase.cs"), later, later);
    expect(await resultOf({ action: "test" })).toMatchObject({ warnings: [expect.stringContaining("PluginBase.cs") as string] });
});

test("keeps the runs of all cases, however many there are", async () => {
    const { localStore } = connect();
    const names = Array.from({ length: 25 }, (_, index) => `case ${index}`);
    await save(
        localStore,
        names.map((name) => approve(name, SERVICE)),
    );
    const { cases } = (await resultOf({ action: "test" })) as { cases: Array<{ run: number }> };
    expect(await resultOf({ action: "recording", run: cases[0]!.run })).toHaveProperty("shown");
});

test("says that only the user can save cases", async () => {
    connect();
    expect(await errorOf({ action: "test" })).toMatch(/Only the user can save some/);
});
