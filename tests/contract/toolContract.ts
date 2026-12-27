/** What the tool relies on in Dataverse and on the disk. The demo and a real environment have to agree. */
import { beforeAll, expect, test } from "vitest";
import type { WorkspaceHost } from "../../src/app/workspaceStore";
import { describeBuild, findBuild, findProjects, type KnownBuild } from "../../src/core/build";
import { endCapture, loadRealCalls, startCapture, type RealCall } from "../../src/core/capture";
import { loadValues } from "../../src/core/change";
import { loadColumns } from "../../src/core/columns";
import { loadTables } from "../../src/core/tables";
import { loadCustomApis } from "../../src/core/customApis";
import { startDebugging, type Stop } from "../../src/core/debug";
import { installHelper, loadHelperState, removeHelper, type Input } from "../../src/core/helper";
import { isNoteOf, LISTENER } from "../../src/core/listening";
import { checkNames } from "../../src/core/names";
import { hasSameValues } from "../../src/core/recordedCall";
import { findRecords } from "../../src/core/records";
import type { Call, Recording } from "../../src/core/recording";
import { readSources, runTarget, type Target } from "../../src/core/run";
import { loadMessage, loadSteps, targetOf, type PluginStep, type Stage } from "../../src/core/steps";
import { idIn } from "../../src/core/webApi";

export interface ContractHost extends Pick<WorkspaceHost, "client" | "actions" | "files" | "localStore" | "startLocal"> {
    /** Of the sample builds. */
    folder: string;
    /** An assembly that a Custom API with one parameter belongs to. */
    assembly: string;
    /** An assembly with a step that has an image. */
    assemblyOfSteps: string;
    account: { id: string; name: string };
    /** Registers a step whose plug-in refuses every change, for accounts with an image for the phone number. `click` tries to change one, and leaves nothing behind. */
    refusingStep: (message: "Create" | "Update", stage: Stage, table?: "task") => Promise<{ id: string; click: () => Promise<unknown> }>;
    /** The same for a changed account, but its plug-in lets every change through. An asynchronous one runs after saving. */
    quietStep: (isAsync?: boolean, column?: "telephone1" | "fax") => Promise<{ id: string; click: () => Promise<unknown> }>;
}

const visitOf = ({ account }: ContractHost, build: KnownBuild) => {
    const inputs: Input[] = [{ name: "Account", type: "EntityReference", table: "account", value: account.id }];
    return { build, target: { className: "Contoso.Sales.PlanVisit", api: null, step: null }, inputs };
};

export const planVisit = (host: ContractHost, build: KnownBuild, keep = false): Promise<Recording> =>
    runTarget(host.files, host.actions, { ...visitOf(host, build), keep });

/** The same on this computer, from line to line. */
export const stepThroughVisit = (host: ContractHost, build: KnownBuild) => stepThrough(host, visitOf(host, build));

export async function stepThrough(
    host: ContractHost,
    order: { build: KnownBuild; target: Target; inputs: Input[] },
): Promise<{ recording: Recording; stops: Stop[] }> {
    const stops: Stop[] = [];
    const session = startDebugging(host, order, [], {
        onStart: () => {},
        onStop(stop) {
            stops.push(stop);
            session.resume("over");
        },
    });
    try {
        return { recording: await session.done, stops };
    } finally {
        await session.end();
    }
}

/** Runs WatchAccount as a step that gets a new phone number, of the account of the host or of a new one with this id. */
export function watchAccount(host: ContractHost, build: KnownBuild, stage: Stage, newId?: string): Promise<Recording> {
    const step: PluginStep = {
        id: null,
        name: "Watch",
        className: "Contoso.Sales.WatchAccount",
        message: newId ? "Create" : "Update",
        table: "account",
        stage,
        isAsync: false,
        filter: [],
        configuration: null,
        userId: null,
        images: [stage === "PostOperation" ? { alias: "after", type: 1, columns: null } : { alias: "before", type: 0, columns: ["name", "telephone1"] }],
        isActive: true,
    };
    const inputs = targetOf(step.message, "account", newId ? null : host.account.id, [
        { name: "telephone1", type: "String", value: "030 12 34" },
        ...(newId ? [{ name: "accountid", type: "Guid" as const, value: newId }] : []),
    ]);
    return runTarget(host.files, host.actions, { build, target: { className: step.className, api: null, step }, inputs, keep: false });
}

export async function openBuild({ files, actions, folder }: ContractHost): Promise<KnownBuild> {
    // Its corrected twin has the same name.
    const project = (await findProjects(files, folder)).find((each) => each.name === "Contoso.Sales" && !each.folder.endsWith("Corrected"))!;
    return describeBuild(files, actions, await findBuild(files, project));
}

const ADDRESS = "https://contract.example";

/** @param isHeard Only one that was there before Dataverse has logged it. The log then has the same one. */
async function waitForCall({ client }: ContractHost, step: string, listener: string, isHeard: boolean, click: () => Promise<unknown>) {
    const heard = new Map<string, RealCall>();
    // Not every server of Dataverse knows the step and the settings at once, and a row can take half a minute.
    for (let tries = 0; tries < 60; tries++) {
        await click().catch(() => {});
        const { calls } = await loadRealCalls(client, step, listener);
        const logged = (await loadRealCalls(client, step)).calls;
        const call = logged.find(({ id }) => !isHeard || heard.has(id));
        if (call) return { call, heard: heard.get(call.id) };
        for (const each of calls) if (!each.isLogged) heard.set(each.id, each);
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Dataverse has not recorded a call.");
}

/** Waits for a call that the registered plug-in refuses, or for one that goes well, and runs WatchAccount with it. */
export async function repeatRealCall(host: ContractHost, message: "Create" | "Update", stage: Stage, isRefused = true): Promise<Recording> {
    const { client, actions } = host;
    const { id, click } = await (isRefused ? host.refusingStep(message, stage) : host.quietStep());
    const columnOf = async (table: string, column: string, filter: string) => {
        const { value } = (await client.getJson(`${table}?$select=${column}${filter}`)) as { value: Array<Record<string, unknown>> };
        return value[0]?.[column];
    };
    const listener = crypto.randomUUID();
    const states = async () => ({
        setting: await columnOf("organizations", "plugintracelogsetting", ""),
        isMarked: await columnOf("sdkmessageprocessingsteps", "enablepluginprofiler", `&$filter=sdkmessageprocessingstepid eq ${id}`),
        isListening:
            (await columnOf("sdkmessageprocessingsteps", "sdkmessageprocessingstepid", `&$filter=sdkmessageprocessingstepid eq ${listener}`)) === listener,
        hasNotes: (await columnOf("annotations", "annotationid", `&$filter=${encodeURIComponent(isNoteOf(listener))}`)) !== undefined,
    });
    const before = await states();
    try {
        const step = (await loadSteps(client, host.assembly)).find((each) => each.id === id)!;
        let call: RealCall;
        try {
            expect(await startCapture(host, ADDRESS, id, listener)).toBe(true);
            expect(await states()).toEqual({ setting: 2, isMarked: true, isListening: true, hasNotes: false });
            ({ call } = await waitForCall(host, id, listener, !isRefused, click));
            // A refused change takes the note with it.
            expect((await states()).hasNotes).toBe(!isRefused);
        } finally {
            await endCapture(host, ADDRESS);
        }
        expect(await states()).toEqual(before);
        expect(call).toMatchObject({
            message,
            table: "account",
            depth: 1,
            save: expect.stringMatching(/^[\da-f-]{36}$/) as string,
            error: isRefused ? (expect.not.stringContaining("Exception") as string) : null,
        });
        const target = { className: "Contoso.Sales.WatchAccount", api: null, step };
        return await runTarget(host.files, actions, { build: await openBuild(host), target, inputs: [], keep: false, call });
    } finally {
        await actions.remove("sdkmessageprocessingstep", id);
    }
}

/** @param more Tests that need the helper too, which is gone at the end. */
export function toolContract(open: () => Promise<ContractHost>, more: () => void = () => {}) {
    let host: ContractHost;
    beforeAll(async () => {
        host = await open();
        if ((await loadHelperState(host.client)).kind !== "ready") await installHelper(host.actions);
    });

    test("the helper arrives as a solution of its own", async () => {
        expect(await loadHelperState(host.client)).toEqual({ kind: "ready" });
    });

    test("a Custom API names its class and its parameters", async () => {
        const apis = await loadCustomApis(host.client, host.assembly);
        expect(apis.length).toBeGreaterThan(0);
        for (const api of apis) {
            expect(api.className).toContain(".");
            expect(api.fields[0]).toMatchObject({ name: expect.stringMatching(/\w/) as string, type: expect.stringMatching(/\w/) as string });
        }
        expect(await loadCustomApis(host.client, "Nobody's.Assembly")).toEqual([]);
    });

    test("a step says what sets it off and what it gets", async () => {
        const steps = await loadSteps(host.client, host.assemblyOfSteps);
        const step = steps.find(({ images }) => images.length)!;
        expect(step.className).toContain(".");
        expect(step.message).toMatch(/^[A-Z]/);
        expect(step.images[0]).toMatchObject({ alias: expect.stringMatching(/\w/) as string, type: expect.any(Number) as number });
        expect(await loadSteps(host.client, "Nobody's.Assembly")).toEqual([]);
        expect(await Promise.all(["update", "Updaet"].map((name) => loadMessage(host.client, name)))).toEqual(["Update", null]);
    });

    test("the columns of a table have a type, and a lookup its table", async () => {
        const [first, later] = await Promise.all([true, false].map((isNew) => loadColumns(host.client, "account", isNew)));
        expect(first!.map(({ name }) => name)).toContain("accountid");
        expect(later!.map(({ name }) => name)).not.toContain("accountid");
        const columns = new Map(later!.map(({ name, type, table }) => [name, [type, table]]));
        expect(["name", "revenue", "primarycontactid", "ownerid", "statuscode"].map((name) => columns.get(name))).toEqual([
            ["String", null],
            ["Money", null],
            ["EntityReference", "contact"],
            ["EntityReference", null],
            ["Picklist", null],
        ]);
        const ofContact = await loadColumns(host.client, "contact", false);
        const kindOf = (wanted: string) => ofContact.flatMap(({ name, type, behavior }) => (name === wanted ? [type, behavior] : []));
        expect(["birthdate", "lastonholdtime"].map(kindOf)).toEqual([
            ["DateTime", "DateOnly"],
            ["DateTime", undefined],
        ]);
    });

    test("the tables have a logical name and a label", async () => {
        const tables = await loadTables(host.client);
        const account = tables.find(({ name }) => name === "account");
        expect(account?.label).toMatch(/\w/);
        expect(account?.label).not.toBe("account");
        expect(tables.every(({ label }) => label)).toBe(true);
    });

    test("a record says what its columns hold", async () => {
        const { id, name } = host.account;
        const { of: valueOf, input, filled } = await loadValues(host.client, "account", id);
        const columns = new Map((await loadColumns(host.client, "account", false)).map((column) => [column.name, column]));
        expect(["name", "primarycontactid"].map((column) => valueOf(columns.get(column)!))).toEqual([name, null]);
        expect(valueOf(columns.get("statuscode")!)).toMatch(/^1 \(.+\)$/);
        // The name, and not the id.
        expect(idIn(valueOf(columns.get("ownerid")!) ?? "")).toBeNull();
        // An owner can also be a team, and only the record knows.
        expect(input(columns.get("ownerid")!)).toMatchObject({
            table: "systemuser",
            value: expect.stringMatching(/^[\da-f-]{36}$/) as unknown,
            recordName: valueOf(columns.get("ownerid")!),
        });
        const shown = new Map(filled.map((each) => [each.name, each.text]));
        expect(shown.get("name")).toBe(name);
        expect(shown.get("ownerid")).toBe(valueOf(columns.get("ownerid")!));
        // Its label alone, and nothing of an empty column.
        expect(shown.get("statuscode")).toMatch(/^[^\d]+$/);
        expect(shown.has("primarycontactid")).toBe(false);
        expect([...shown.keys()].filter((key) => !/^\w+$/.test(key))).toEqual([]);
    });

    test("a record is found by its name and by its id", async () => {
        const { id, name } = host.account;
        expect(await findRecords(host.client, "account", name.slice(1))).toContainEqual({ id, name });
        expect(await findRecords(host.client, "account", id)).toEqual([{ id, name }]);
        expect((await findRecords(host.client, "account", "")).length).toBeGreaterThan(1);
        await expect(findRecords(host.client, "plugkit_nothing", "")).rejects.toMatchObject({ problem: "noTable" });
    });

    test("the helper says what is in a build and gets what it needs", async () => {
        const build = await openBuild(host);
        expect(build).toMatchObject({ assembly: "Contoso.Sales", version: "1.5.0.0", missing: [] });
        expect(build.classes).toContain("Contoso.Sales.PlanVisit");
        expect(build.dependencies.map((path) => path.replace(/.*[\\/]/, ""))).toContain("Contoso.Pricing.dll");
    });

    test("names in the code that the environment does not have are found without a run", async () => {
        const { wrong } = await checkNames(host.files, host.actions, host.client, await openBuild(host));
        const found = wrong.filter(({ places }) => places.some(({ method }) => method === "Names.Run"));
        expect(found.map(({ table, name }) => [table, name].filter(Boolean).join(".")).sort()).toEqual([
            "account.accountidx",
            "account.namex",
            "account.ratingx",
            "account.revenuex",
            "account.statuscodex",
            "accountx",
            "contact.createdonx",
            "contact.emailx",
            "contact.lastnamex",
            "contact.statecodex",
            "descriptionx",
            "task.subjectx",
        ]);
        expect(found.find(({ name }) => name === "revenuex")?.similar).toBe("revenue");
        // Whatever ends in x is wrong. Everything else is there, also columns that hundreds of tables have.
        const inSample = wrong.filter(({ places }) => places.some(({ method }) => method.startsWith("Names.")));
        expect(inSample.filter(({ name }) => !name.endsWith("x"))).toEqual([]);
        expect(inSample).toHaveLength(46);
    });

    test("a run answers with every line, the calls and the code behind them", async () => {
        const build = await openBuild(host);
        const recording = await planVisit(host, build);
        expect(recording.crash).toBeNull();
        expect(recording.outputs.map(({ name, text }) => [name, text.split(" ")[0]])).toEqual([
            ["Visit", "task"],
            ["Open", "0"],
        ]);
        expect(recording.calls.map(({ message, table }) => [message, table])).toEqual([
            ["Retrieve", "account"],
            ["Create", "task"],
            ["RetrieveMultiple", "task"],
        ]);
        const sources = await readSources(host.files, recording, build.builtAt);
        const lineOf = ({ step }: Call) => {
            const { file, line } = recording.steps[step!]!;
            return sources[file]!.lines[line - 1];
        };
        expect(lineOf(recording.calls[1]!)).toContain("service.Create(visit)");
    });

    test("on the computer of the user the code goes the same way and finds what it has written", async () => {
        const build = await openBuild(host);
        const inEnvironment = await planVisit(host, build);
        const { recording, stops } = await stepThroughVisit(host, build);
        expect(recording.crash).toBeNull();
        const course = ({ steps, calls, outputs }: Recording) => ({
            lines: steps.map(({ method, line }) => `${method} ${line}`),
            calls: calls.map(({ message, table, error }) => [message, table, error]),
            // Without the id of the new task.
            outputs: outputs.map(({ name, text }) => [name, text.split(" ")[0]]),
        });
        expect(course(recording)).toEqual(course(inEnvironment));
        expect(stops[0]!.open).toHaveLength(2);
        const beforeTheEnd = stops.findLast(({ open }) => open.length === 2)!;
        expect(beforeTheEnd.recording.calls.map(({ message }) => message)).toEqual(["Retrieve", "Create", "RetrieveMultiple"]);
    });

    test("a step before saving shows what it makes of the target", async () => {
        const { crash, target } = await watchAccount(host, await openBuild(host), "PreOperation");
        expect(crash).toBeNull();
        expect(target).toEqual([
            { name: "telephone1", type: "string", text: '"0301234"' },
            { name: "description", type: "string", text: '"Phone was 030 99"' },
        ]);
    });

    test("a real call is recorded only while the tool waits for one, and new code gets what the old one got", { timeout: 150_000 }, async () => {
        const { crash, target } = await repeatRealCall(host, "Update", "PreOperation");
        expect(crash).toBeNull();
        expect(target).toEqual([
            { name: "telephone1", type: "string", text: '"0301234"' },
            { name: "description", type: "string", text: '"Phone was 030 99"' },
        ]);
    });

    more();

    // Its changes stay, and other plug-ins of the environment can add to them.
    test("a real call that goes well is there before Dataverse has logged it", { timeout: 200_000 }, async () => {
        const { crash, target } = await repeatRealCall(host, "Update", "PreOperation", false);
        expect(crash).toBeNull();
        expect(target).toContainEqual({ name: "description", type: "string", text: expect.stringMatching(/^"Phone was \+?[\d ]+"$/) as string });
    });

    test.each([false, true])(
        "a call has the same values in the note of the helper and in the log (asynchronous: %s)",
        { timeout: 150_000 },
        async (isAsync) => {
            const { id, click } = await host.quietStep(isAsync, "fax");
            try {
                const listener = crypto.randomUUID();
                await startCapture(host, ADDRESS, id, listener);
                const { call, heard } = await waitForCall(host, id, listener, true, click);
                expect(call).toMatchObject({ message: "Update", table: "account", error: null });
                expect(hasSameValues(call.recorded, heard!.recorded)).toBe(true);
            } finally {
                await endCapture(host, ADDRESS);
                await host.actions.remove("sdkmessageprocessingstep", id);
            }
        },
    );

    // After all the others, because Dataverse runs a step for a while after it is gone, and this one refuses every new task.
    test("a call that a trial sets off is logged, but is no real one", { timeout: 150_000 }, async () => {
        const { client, actions } = host;
        const { id } = await host.refusingStep("Create", "PreOperation", "task");
        try {
            const listener = crypto.randomUUID();
            await startCapture(host, ADDRESS, id, listener);
            const build = await openBuild(host);
            let logged: string[] = [];
            let calls: RealCall[] = [];
            for (let tries = 0; tries < 40 && !logged.length; tries++) {
                await planVisit(host, build);
                ({ rows: logged, calls } = await loadRealCalls(client, id, listener));
                if (!logged.length) await new Promise((resolve) => setTimeout(resolve, 2000));
            }
            expect(logged).not.toEqual([]);
            expect(calls).toEqual([]);
        } finally {
            await endCapture(host, ADDRESS);
            await actions.remove("sdkmessageprocessingstep", id);
        }
    });

    test("the helper leaves nothing behind, not even while a window waits", { timeout: 150_000 }, async () => {
        const { id, click } = await host.quietStep();
        const rowsOf = async (url: string) => ((await host.client.getJson(url)) as { value: unknown[] }).value;
        const notes = () => rowsOf(`annotations?$select=annotationid&$filter=${encodeURIComponent("startswith(subject,'plugkit_call ')")}`);
        const listening = () => rowsOf(`sdkmessageprocessingsteps?$select=name&$filter=${encodeURIComponent(`plugintypeid/typename eq '${LISTENER}'`)}`);
        try {
            await startCapture(host, ADDRESS, id, crypto.randomUUID());
            for (let tries = 0; tries < 60 && !(await notes()).length; tries++) {
                await click();
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
            expect(await notes()).not.toEqual([]);
            expect(await listening()).not.toEqual([]);
            // Its plug-in would otherwise go with the helper.
            await host.actions.remove("sdkmessageprocessingstep", id);
            await removeHelper(host.client, host.actions);
            expect([await notes(), await listening()]).toEqual([[], []]);
        } finally {
            await endCapture(host, ADDRESS);
        }
        expect(await loadHelperState(host.client)).toEqual({ kind: "missing" });
        expect(await loadCustomApis(host.client, "PluginToolkit.Helper")).toEqual([]);
    });
}
