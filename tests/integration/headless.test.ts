/** What an AI gets: the entry PPTB calls, and the contract declared for it (pptb.config.json). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { correct, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { INPUT_TYPES } from "../../src/core/helper";
import type { RawRecording } from "../../src/core/recording";
import { call, connect, disconnect, errorOf, logs, resultOf, toDisk } from "../support/agent";

const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const approve = (value: unknown) => ({ action: "run", target: "con_ApproveOpportunity", inputs: [{ name: "Target", value }] });

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const UPDATE = "Contoso.Sales.WatchAccount: Update of account";

const without = (api: string) => (world: FakeWorld) => (world.customApis = world.customApis.filter(({ uniquename }) => uniquename !== api));

afterEach(disconnect);

describe("list", () => {
    test("names what can be run and what it needs", async () => {
        connect((world) => {
            without("con_PlanVisit")(world);
            world.classes["Contoso.Sales"]!.pop();
        });
        expect(await resultOf({ action: "list" })).toEqual({
            environment: "Contoso",
            project: "Contoso.Sales",
            build: {
                dll: expect.stringMatching(/Contoso\.Sales\.dll$/) as string,
                builtAt: expect.stringMatching(/^\d{4}-.*Z$/) as string,
                version: "1.5.0.0",
            },
            targets: [
                {
                    target: "con_ApproveOpportunity",
                    class: "Contoso.Sales.ApproveOpportunity",
                    inputs: [
                        { name: "Target", type: "EntityReference", table: "opportunity", required: true },
                        { name: "Comment", type: "String", required: false },
                    ],
                },
                { target: "Contoso.Sales.CleanPhone", class: "Contoso.Sales.CleanPhone", inputs: null },
                { target: "Contoso.Sales.PlanVisit", class: "Contoso.Sales.PlanVisit", inputs: null },
            ],
        });
    });

    test("asks for the project when there are several", async () => {
        const { folder } = connect(({ files }) => {
            const project = files.get("C:\\Source\\Contoso\\Sales\\Contoso.Sales.csproj")!;
            files.set("C:\\Source\\Contoso\\Service\\Contoso.Service.csproj", project);
        });
        expect(await errorOf({ action: "list" })).toMatch(/project: Contoso\.Sales, Contoso\.Service/);
        expect(await resultOf({ action: "list", project: "contoso.sales" })).toMatchObject({ project: "Contoso.Sales" });
        // One of them can be named by its folder, too.
        expect(await resultOf({ action: "list", folder: join(folder, "Sales") })).toMatchObject({ project: "Contoso.Sales" });
    });

    test("warns of a build that is older than the code, or not complete", async () => {
        connect(({ files }) => {
            files.get("C:\\Source\\Contoso\\Sales\\PlanVisit.cs")!.changedAt = Date.now();
            files.delete("C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462\\Contoso.Pricing.dll");
        });
        const { warnings } = (await resultOf({ action: "list" })) as { warnings: string[] };
        expect(warnings).toEqual([expect.stringMatching(/after this build \(PlanVisit\.cs\)/), expect.stringMatching(/Contoso\.Pricing/)]);
    });

    test("does not take the code of another project inside the folder for its own", async () => {
        connect(({ files }) => {
            const changedAt = Date.now();
            files.set("C:\\Source\\Contoso\\Sales\\Tests\\Sales.Tests.csproj", { text: `<PackageReference Include="xunit" />`, changedAt });
            files.set("C:\\Source\\Contoso\\Sales\\Tests\\ApproveTests.cs", { text: "", changedAt });
        });
        expect(await resultOf({ action: "list" })).not.toHaveProperty("warnings");
    });
});

describe("steps", () => {
    const update = { action: "run", target: UPDATE, record: CONTOSO, changes: [{ name: "telephone1", value: "030 12 34" }] };

    test("are listed with what sets them off and what they get", async () => {
        connect();
        const { targets } = (await resultOf({ action: "list" })) as { targets: Array<{ class: string }> };
        expect(targets.filter((each) => each.class.endsWith("WatchAccount"))).toEqual([
            {
                target: "Contoso.Sales.WatchAccount: Delete of account",
                class: "Contoso.Sales.WatchAccount",
                step: { message: "Delete", table: "account", stage: "PreOperation", images: [{ alias: "before", type: "PreImage" }] },
            },
            {
                target: UPDATE,
                class: "Contoso.Sales.WatchAccount",
                step: {
                    message: "Update",
                    table: "account",
                    stage: "PreOperation",
                    onlyFor: ["name", "telephone1"],
                    images: [{ alias: "before", type: "PreImage", columns: ["name", "telephone1"] }],
                },
            },
        ]);
    });

    test("run for a change of a record and tell what became of the target", async () => {
        const { world } = connect();
        expect(await resultOf(update)).toMatchObject({
            outcome: "completed",
            target: [
                { column: "telephone1", type: "string", text: '"0301234"' },
                { column: "description", type: "string", text: '"Phone was 030 99"' },
            ],
        });
        expect(world.asked).toMatchObject([
            {
                className: "Contoso.Sales.WatchAccount",
                message: "Update",
                keep: false,
                inputs: [
                    { name: "Target", type: "Entity", table: "account", value: CONTOSO, items: [{ name: "telephone1", type: "String", value: "030 12 34" }] },
                ],
                step: { stage: 20, mode: 0, table: "account", images: [{ alias: "before", type: 0, columns: ["name", "telephone1"] }] },
            },
        ]);
    });

    test("that are registered run with everything that is registered for them", async () => {
        const user = "11111111-0000-4000-8000-000000000001";
        const { world } = connect((each) => {
            Object.assign(each.steps[0]!, {
                name: `${UPDATE} `,
                mode: 1,
                stage: 40,
                configuration: "Ring",
                _impersonatinguserid_value: user,
                filteringattributes: "name, telephone1",
            });
        });
        expect(await resultOf(update)).not.toHaveProperty("warnings");
        const id = world.steps[0]!.sdkmessageprocessingstepid;
        expect(world.asked).toMatchObject([{ step: { id, name: UPDATE, stage: 40, mode: 1, configuration: "Ring", userId: user } }]);
    });

    test("take the types of the columns from the environment", async () => {
        const { world } = connect();
        const changes = [
            { name: "revenue", value: 1.5 },
            { name: "primarycontactid", value: SERVICE },
            { name: "ownerid", value: SERVICE, table: "team" },
            { name: "name", value: null },
        ];
        const { warnings } = (await resultOf({ ...update, changes })) as { warnings?: string[] };
        expect(warnings).toBeUndefined();
        expect((world.asked[0] as { inputs: [{ items: object[] }] }).inputs[0].items).toEqual([
            { name: "revenue", type: "Money", value: "1.5" },
            { name: "primarycontactid", type: "EntityReference", value: SERVICE, table: "contact" },
            { name: "ownerid", type: "EntityReference", value: SERVICE, table: "team" },
            { name: "name", type: "String", value: null },
        ]);
    });

    test("warn when Dataverse would not call them", async () => {
        connect((world) => {
            world.steps[0]!.statecode = 1;
        });
        const { warnings } = (await resultOf({ ...update, changes: [{ name: "revenue", value: 1 }] })) as { warnings: string[] };
        expect(warnings).toEqual([expect.stringMatching(/switched off/), expect.stringMatching(/only listens to name, telephone1/)]);
    });

    test("can be described for a class that is not registered", async () => {
        const { world } = connect((each) => {
            each.steps = [];
        });
        const images = [{ alias: "after", type: "PostImage", columns: ["name"] }];
        const trigger = { message: "Update", table: "account", stage: "PostOperation", async: true, images, configuration: "Ring" };
        await resultOf({ ...update, target: "WatchAccount", trigger });
        expect(world.asked).toMatchObject([
            { step: { id: null, stage: 40, mode: 1, configuration: "Ring", images: [{ alias: "after", type: 1, columns: ["name"] }] } },
        ]);
    });

    test("say which images they cannot have", async () => {
        const { world } = connect();
        const images = [
            { alias: "before", type: "PreImage" },
            { alias: "after", type: "PostImage" },
            { alias: "both", type: "Both" },
        ];
        const warningsFor = async (trigger: object, others: object) => {
            const { warnings } = (await resultOf({ action: "run", target: "WatchAccount", trigger: { images, ...trigger }, ...others })) as {
                warnings?: string[];
            };
            return warnings?.join();
        };
        const changes = [{ name: "name", value: "Fabrikam" }];
        const inputs = [{ name: "EntityMoniker", type: "EntityReference", table: "account", value: CONTOSO }];
        expect(await warningsFor({ message: "create", table: "account", stage: "PostOperation" }, { record: null, changes })).toMatch(
            /get them: before \(PreImage\), both \(PreImage\)\./,
        );
        expect(await warningsFor({ message: "Update", table: "account", stage: "PreOperation" }, { record: CONTOSO, changes })).toMatch(
            /get them: after \(PostImage\), both \(PostImage\)\./,
        );
        expect(await warningsFor({ message: "Delete", table: "account", stage: "PostOperation" }, { record: CONTOSO })).toMatch(
            /get them: after \(PostImage\), both \(PostImage\)\./,
        );
        expect(await warningsFor({ message: "SetState", table: "account", stage: "PostOperation" }, { inputs })).toMatch(
            /get them: after \(PostImage\), both \(PostImage\)\.,.*does not carry out SetState/,
        );
        expect(await warningsFor({ message: "SetState", table: null, stage: "PreOperation" }, {})).toMatch(
            /get them: before \(PreImage\), after \(PostImage\), both \(PreImage\), both \(PostImage\)\./,
        );
        const saved = await warningsFor({ message: "Update", table: "account", stage: "PostOperation" }, { record: CONTOSO, changes });
        expect(saved).toBeUndefined();
        expect(world.asked.map((each) => (each as { message: string }).message)).toEqual(["Create", "Update", "Delete", "SetState", "SetState", "Update"]);
    });

    test.each([
        ["PreValidation", /Target lacks default values/],
        [
            "PreOperation",
            /Target lacks owninguser, owningbusinessunit, statecode, statuscode, createdby, createdon, modifiedby, modifiedon, default values of other columns/,
        ],
        ["PostOperation", /Target lacks default values/],
    ])("say what the Target of a new record lacks in %s", async (stage, message) => {
        connect();
        const trigger = { message: "Create", table: "account", stage };
        // What the change sets itself is there.
        const changes = [
            { name: "accountid", value: SERVICE },
            { name: "ownerid", table: "systemuser", value: SERVICE },
        ];
        const { warnings } = (await resultOf({ ...update, target: "WatchAccount", trigger, record: null, changes })) as { warnings: string[] };
        expect(warnings).toEqual([expect.stringMatching(message)]);
    });

    test("that are registered for every table have to be described with one", async () => {
        const { world } = connect((each) => {
            each.steps[0]!.sdkmessagefilterid = null;
            each.steps[1]!.sdkmessagefilterid = { primaryobjecttypecode: "none" };
        });
        expect(await errorOf(update)).toMatch(/registered for every table/);
        expect(await errorOf({ ...update, target: "Contoso.Sales.WatchAccount: Delete of account", changes: null })).toMatch(/registered for every table/);
        expect(world.asked).toEqual([]);
    });

    test("with the same name are told apart by their ids", async () => {
        const { world } = connect((each) => {
            each.steps[1]!.name = UPDATE;
        });
        const ids = world.steps.map((each) => each.sdkmessageprocessingstepid);
        expect(await errorOf(update)).toContain(ids.join(", "));
        await resultOf({ ...update, target: ids[0] });
    });

    test.each([
        [{ record: undefined }, /record must be the complete id of the record of account/],
        [{ changes: undefined }, /changes must be a list/],
        [{ changes: [{ name: "telephon1", value: "1" }] }, /account has no column "telephon1" .* Do you mean telephone1\?/],
        [{ changes: [{ name: "revenue", value: "much" }] }, /revenue must be a number/],
        [{ changes: [{ name: "ownerid", value: SERVICE }] }, /ownerid needs table/],
        [{ inputs: [] }, /takes record and changes/],
        [{ target: "Contoso.Sales.WatchAccount: Delete of account" }, /changes no columns/],
        [{ target: "con_ApproveOpportunity" }, /record and changes are for steps/],
        [{ trigger: "Update", target: "WatchAccount" }, /trigger must be an object/],
        [{ trigger: { message: "Update", table: "account" }, target: "WatchAccount" }, /stage must be one of PreValidation, PreOperation, PostOperation/],
        [{ trigger: { message: "Update", table: "accountx", stage: "PreOperation" }, target: "WatchAccount" }, /no table "accountx"/],
        [
            { trigger: { message: "Create", table: "account", stage: "PreOperation" }, target: "WatchAccount" },
            /Leave out record\. To choose the id, name the id column of account in changes/,
        ],
        [{ trigger: { message: "Update", stage: "PreOperation" }, target: "WatchAccount" }, /trigger needs table for Update/],
        [{ trigger: { message: "Updaet", stage: "PreOperation" }, target: "WatchAccount" }, /no message "Updaet"/],
        [{ changes: [{ name: "createdon", value: "2026-01-31T10:00:00Z" }] }, /"createdon" that can be set here/],
        [{ trigger: { message: "Update", table: "account", stage: "PreOperation", async: true }, target: "WatchAccount" }, /only a step in PostOperation/],
        [{ trigger: { message: "Assign", table: "account", stage: "PreOperation" }, target: "WatchAccount" }, /parameters of Assign in inputs/],
    ])("say what is wrong with %j", async (part, message) => {
        const { world } = connect();
        expect(await errorOf({ ...update, ...part })).toMatch(message);
        expect(world.asked).toEqual([]);
    });
});

describe("check", () => {
    test("names what the code uses and the environment does not have, with the likely name and the place", async () => {
        const { world } = connect();
        const { missing, inNoTable, checked } = (await resultOf({ action: "check" })) as Record<"missing" | "inNoTable" | "checked", object[]>;
        expect(missing).toContainEqual({ table: "accountx", similar: "account", at: ["Sales/Names.cs:28"] });
        expect(missing).toContainEqual({ column: "namex", table: "account", similar: "name", at: ["Sales/Names.cs:31", "Sales/Names.cs:45"] });
        // Only the early-bound class of a record names this one.
        expect(missing).toContainEqual({ table: "lostx", at: ["Sales/Names.cs:116"] });
        // Nothing is near enough to it.
        expect(missing).toContainEqual({ column: "emailx", table: "contact", at: ["Sales/Names.cs:35"] });
        expect(inNoTable).toContainEqual({ column: "descriptionx", at: ["Sales/Names.cs:43"] });
        expect(checked).toEqual({ tables: 11, columns: 62 });
        expect(world.asked).toEqual([]);
    });

    test("shortens a long list and says by how much", async () => {
        const places = [1, 2, 3, 4, 5, 6].map((line) => ({ method: "A.Run", file: null, line }));
        const wrong = (table: string | null, count: number) =>
            Array.from({ length: count }, (_, index) => places.map((place) => ({ kind: "column", name: `wrong${index}`, table, ...place }))).flat();
        connect((world) => (world.names = JSON.stringify({ names: [...wrong("account", 51), ...wrong(null, 52)] })));
        const { missing, inNoTable, ...rest } = (await resultOf({ action: "check" })) as Record<"missing" | "inNoTable", object[]>;
        expect([missing.length, inNoTable.length]).toEqual([50, 50]);
        expect(rest).toMatchObject({ moreMissing: 1, moreInNoTable: 2 });
    });

    test("says so when everything is there", async () => {
        const right = { kind: "table", name: "account", table: null, method: "A.Run", file: null, line: 0 };
        connect((world) => (world.names = JSON.stringify({ names: [right] })));
        expect(await resultOf({ action: "check" })).toEqual({ environment: "Contoso", project: "Contoso.Sales", checked: { tables: 1, columns: 0 } });
    });
});

describe("run", () => {
    test("leads to the line that failed, with its code and its variables", async () => {
        const { world } = connect();
        const result = await resultOf(approve(FRAMEWORK));
        expect(result).toMatchObject({
            outcome: "failed",
            error: {
                type: "System.NullReferenceException",
                message: "Object reference not set to an instance of an object.",
                reported: "The operation failed: Object reference not set to an instance of an object.",
                file: "Sales/ApproveOpportunity.cs",
                line: 16,
                method: "ApproveOpportunity.Run",
                code: expect.arrayContaining([expect.stringMatching(/^> 16: .*value\.Value > limit/)]) as string[],
                variables: { value: "null", limit: "50000" },
            },
            calls: [
                { call: 0, does: "Retrieve opportunity", line: 11 },
                { call: 1, does: "RetrieveMultiple con_setting" },
            ],
        });
        expect(world.asked).toMatchObject([{ keep: false, inputs: [{ name: "Target", type: "EntityReference", table: "opportunity", value: FRAMEWORK }] }]);
    });

    test("tells what a run without an error gave back", async () => {
        connect();
        const result = await resultOf(approve(SERVICE));
        expect(result).toMatchObject({
            outcome: "completed",
            outputs: [{ name: "ApprovalCount", text: "2" }],
            traces: [{ text: "2 approvals", file: "Sales/ApproveOpportunity.cs" }],
        });
        expect(result).not.toHaveProperty("error");
    });

    test("shows no line of a file that has changed since the build, wherever it is", async () => {
        const inCore = (world: FakeWorld) => {
            const file = "C:\\Source\\Contoso\\Sales\\ApproveOpportunity.cs";
            const { text } = world.files.get(file)!;
            world.files.delete(file);
            world.files.set("C:\\Source\\Contoso\\Core\\ApproveOpportunity.cs", { text: `\n\n\n${text}`, changedAt: Date.now() });
        };
        const { world, folder } = connect(inCore);
        for (const run of world.runs) run.recording = run.recording.replaceAll(`${folder}/Sales/Approve`, `${folder}/Core/Approve`);
        const result = await resultOf(approve(FRAMEWORK));
        const warnings = [expect.stringMatching(/after this build \(ApproveOpportunity\.cs\)/) as string];
        expect(result).toMatchObject({ warnings, error: { file: "Core/ApproveOpportunity.cs", line: 16 } });
        expect((result as { error: object }).error).not.toHaveProperty("code");
        expect(await resultOf({ action: "recording", count: 1 })).toMatchObject({ warnings, shown: [{ line: 16 }] });
    });

    test("says what is missing: code it cannot read, steps in the middle, and variables", async () => {
        const { world, folder } = connect();
        for (const run of world.runs) {
            const recording = JSON.parse(run.recording.replaceAll(`${folder}/Sales/PluginBase`, "/elsewhere/PluginBase")) as { events: unknown[] };
            recording.events.push(["skip", 900], ["novalues"]);
            run.recording = JSON.stringify(recording);
        }
        const warnings = [/could not read \/elsewhere\/PluginBase\.cs,/, /only recorded up to step \d+/, /^900 entries/].map(
            (each) => expect.stringMatching(each) as string,
        );
        expect(await resultOf(approve(SERVICE))).toMatchObject({ warnings });
        expect(await resultOf({ action: "recording" })).toMatchObject({ warnings });
    });

    test("never keeps what it writes", async () => {
        const { world } = connect();
        expect(await errorOf({ ...approve(SERVICE), keep: true })).toMatch(/Only the user/);
        expect(world.asked).toEqual([]);
    });

    test("takes the inputs of a class without a Custom API with their types, and numbers as they are", async () => {
        const { world } = connect((each) => {
            without("con_PlanVisit")(each);
            each.runs.find(({ className }) => className.endsWith("PlanVisit"))!.record = null;
        });
        const inputs = [
            { name: "Limit", type: "Decimal", value: 1.234 },
            { name: "Rate", type: "Float", value: 1e-7 },
            { name: "IsUrgent", type: "Boolean", value: false },
            { name: "Tags", type: "StringArray", value: ["a", "b"] },
            { name: "Visit", type: "Entity", table: "task", columns: [{ name: "prioritycode", type: "Picklist", value: 2 }] },
            // The edge cases of a plug-in: what is there, but empty.
            { name: "Comment", type: "String", value: "" },
            { name: "None", type: "StringArray", value: [] },
            { name: "Texts", type: "StringArray", value: ["a", ""] },
            {
                name: "Cleared",
                type: "Entity",
                table: "account",
                columns: [
                    { name: "telephone1", type: "String", value: null },
                    { name: "revenue", type: "Money", value: null },
                    { name: "parentaccountid", type: "EntityReference", table: "account", value: null },
                ],
            },
        ];
        await resultOf({ action: "run", target: "PlanVisit", inputs });
        expect(world.asked).toMatchObject([
            {
                className: "Contoso.Sales.PlanVisit",
                inputs: [
                    { name: "Limit", value: "1.234" },
                    { name: "Rate", value: "1e-7" },
                    { name: "IsUrgent", value: "false" },
                    { name: "Tags", items: [{ value: "a" }, { value: "b" }] },
                    { name: "Visit", table: "task", items: [{ name: "prioritycode", type: "Picklist", value: "2" }] },
                    { name: "Comment", value: "" },
                    { name: "None", items: [] },
                    { name: "Texts", items: [{ value: "a" }, { value: "" }] },
                    {
                        name: "Cleared",
                        items: [
                            { name: "telephone1", value: null },
                            { name: "revenue", value: null },
                            { name: "parentaccountid", value: null },
                        ],
                    },
                ],
            },
        ]);
    });

    test.each([
        [{ target: "con_Nothing" }, /con_ApproveOpportunity, con_PlanVisit, .*: Update of account, Contoso.Sales.CleanPhone, Contoso.Sales.PlanVisitAgain/],
        [{ inputs: [] }, /required: Target/],
        [{ inputs: [{ name: "Target", value: "Contoso" }] }, /Target must be the complete id/],
        [{ inputs: [{ name: "target", value: FRAMEWORK }] }, /no input "target".*Target, Comment/],
        [{ inputs: [{ name: "Target", value: { id: FRAMEWORK } }] }, /Target: value must be a text/],
        [{ inputs: [{ name: "Target" }] }, /Target needs a value/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "DateTime", value: "2027-01-31T10:00:00" }] }, /At must be a date with its time zone/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "DateTime", value: 5 }] }, /At must be a date/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "DateTime", value: "2027-01-31T25:00:00Z" }] }, /At must be a date/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "Boolean", value: "yes" }] }, /At must be true or false/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "EntityReference", value: FRAMEWORK }] }, /At needs table/],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "DateTime", value: "2027-02-31T10:00:00Z" }] }, /there is no 2027-02-31/],
        [
            { target: "PlanVisitAgain", inputs: [{ name: "At", type: "Entity", table: "account", id: FRAMEWORK }] },
            /At, of type Entity, has no "id", only .*value, table, columns/,
        ],
        [
            { target: "PlanVisitAgain", inputs: [{ name: "At", type: "Entity", table: "account", columns: [{ name: "x", type: "String", text: "" }] }] },
            /x, of type String, has no "text"/,
        ],
        [{ target: "PlanVisitAgain", inputs: [{ name: "At", type: "DateTime", value: "2027-13-01T10:00:00Z" }] }, /At: there is no 2027-13-01/],
        [{ inputs: [{ name: "Target", value: FRAMEWORK, table: 5 }] }, /Target: table must be/],
        [{ inputs: [{ name: "Target", value: FRAMEWORK, table: "account" }] }, /Target is a record of opportunity/],
        [{ target: "PlanVisitAgain", input: [] }, /no "input", only .*inputs/],
        [{ inputs: [1, 2].map(() => ({ name: "Target", value: FRAMEWORK })) }, /Target is there twice/],
        [{ inputs: "Target" }, /inputs must be a list/],
    ])("says what is wrong with %j", async (part, message) => {
        const { world } = connect(({ classes }) => classes["Contoso.Sales"]!.push("Contoso.Sales.PlanVisitAgain"));
        expect(await errorOf({ ...approve(FRAMEWORK), ...part })).toMatch(message);
        expect(world.asked).toEqual([]);
    });

    test("needs the name of the Custom API when a class stands behind two", async () => {
        const { world } = connect(({ customApis }) => customApis.push({ ...customApis[0]!, uniquename: "con_ApproveAgain" }));
        expect(await errorOf({ ...approve(FRAMEWORK), target: "ApproveOpportunity" })).toMatch(/con_ApproveAgain, con_ApproveOpportunity/);
        await resultOf({ ...approve(FRAMEWORK), target: "con_ApproveAgain" });
        expect(world.asked).toMatchObject([{ message: "con_ApproveAgain" }]);
    });
});

describe("compare", () => {
    test("tells what a correction has changed, from the code to the result", async () => {
        const { world } = connect();
        const { run: before } = (await resultOf(approve(FRAMEWORK))) as { run: number };
        // Another record in between is not what the correction is compared with.
        await resultOf(approve(SERVICE));
        correct(world);
        toDisk(world);
        const { run: after } = (await resultOf(approve(FRAMEWORK))) as { run: number };
        const result = await resultOf({ action: "compare" });
        expect(result).toMatchObject({
            before: { run: before, outcome: "failed", error: expect.stringMatching(/^System\.NullReferenceException: Object/) as string },
            after: { run: after, outcome: "completed" },
            code: [
                {
                    file: "Sales/ApproveOpportunity.cs",
                    changed: [
                        expect.stringMatching(/^- 16: .*value\.Value > limit/) as string,
                        expect.stringMatching(/^\+ 16: .*\(value\?\.Value \?\? 0\) > limit/) as string,
                    ],
                },
            ],
            parting: {
                before: { line: 16, variables: { value: "null" }, throws: expect.stringMatching(/^System\.NullReferenceException/) as string },
                after: { line: 16, variables: { value: "null" }, set: { steps: "1" }, next: { line: 18 } },
            },
            outputs: [{ name: "ApprovalCount", after: "1" }],
            calls: { onlyAfter: { calls: [{ does: "Create task", line: 20 }] } },
        });
        expect(result).not.toHaveProperty("inputs");
        expect(result).not.toHaveProperty("firstOtherValues");
        expect(result).not.toHaveProperty("warnings");
    });

    test("tells what another record makes of the same code", async () => {
        connect();
        const { run: before } = (await resultOf(approve(FRAMEWORK))) as { run: number };
        await resultOf(approve(SERVICE));
        const result = await resultOf({ action: "compare", before });
        expect(result).toMatchObject({
            inputs: { before: expect.stringContaining(FRAMEWORK) as string, after: expect.stringContaining(SERVICE) as string },
            firstOtherValues: expect.arrayContaining([
                { name: "value", step: expect.any(Number) as number, file: "Sales/ApproveOpportunity.cs", line: 14, before: "null", after: "80000" },
            ]) as object[],
        });
        expect(result).not.toHaveProperty("code");
    });

    /** Runs the same call twice, each time with something else in its recording. */
    async function compareWith(change: (raw: RawRecording, isLater: boolean) => unknown) {
        const { world } = connect();
        const recorded = world.runs.map((run) => run.recording);
        for (const isLater of [false, true]) {
            world.runs.forEach((run, index) => {
                const raw = JSON.parse(recorded[index]!) as RawRecording;
                change(raw, isLater);
                run.recording = JSON.stringify(raw);
            });
            await resultOf(approve(SERVICE));
        }
        return resultOf({ action: "compare" });
    }

    test("tells what a call of both has asked differently", async () => {
        const result = await compareWith(({ events }, isLater) => {
            for (const event of events) if (isLater && event[0] === "c" && event[2] === "Create") event[4] = event[4].replace("Approval 2", "Approval 3");
        });
        expect(result).toMatchObject({
            sameWay: true,
            calls: {
                changed: {
                    calls: [
                        {
                            does: "Create task",
                            callBefore: 3,
                            callAfter: 3,
                            line: 20,
                            request: { before: expect.stringContaining("Approval 2") as string, after: expect.stringContaining("Approval 3") as string },
                        },
                    ],
                },
            },
        });
    });

    test("tells where long texts begin to differ, and knows the new records of both runs", async () => {
        const text = "x".repeat(5000);
        const result = await compareWith(({ events, outputs }, isLater) => {
            const id = `c0a80009-0000-4000-8000-00000000000${isLater ? 2 : 1}`;
            for (const event of events) if (event[0] === "c" && event[2] === "Create" && event[4].includes("Approval 1")) event[5] = id;
            outputs.push({ name: "Code", type: isLater ? "OptionSetValue" : "int", text: "5" });
            outputs.push({ name: "Task", type: "Guid", text: id }, { name: "Json", type: "string", text: `${text}${isLater ? "new" : "old"}` });
        });
        expect(result).toMatchObject({
            sameWay: true,
            outputs: [
                { name: "Code", type: { before: "int", after: "OptionSetValue" } },
                { name: "Json", before: expect.stringMatching(/xold$/) as string, after: expect.stringMatching(/xnew$/) as string },
            ],
        });
        expect(result).not.toHaveProperty("calls");
    });

    test("says so when the builds differ in nothing the runs went through", async () => {
        const { world } = connect();
        await resultOf(approve(SERVICE));
        for (const [path, file] of world.files) if (path.includes("\\bin\\")) file.changedAt = Date.now();
        toDisk(world);
        await resultOf(approve(SERVICE));
        expect(await resultOf({ action: "compare" })).toMatchObject({ warnings: [expect.stringMatching(/such as a constant/)] });
    });

    test("passes on what to know of the runs", async () => {
        const result = await compareWith(({ events }, isLater) => isLater && events.splice(10, 0, ["novalues"]));
        expect(result).toMatchObject({ warnings: [expect.stringMatching(/^Run \d+: The variables were only recorded up to step/)] });
    });

    test("tells that a step was described in another way", async () => {
        connect();
        const watch = (stage: string) => ({
            action: "run",
            target: "Contoso.Sales.WatchAccount",
            trigger: { message: "Update", table: "account", stage },
            record: CONTOSO,
            changes: [{ name: "name", value: "Contoso" }],
        });
        await resultOf(watch("PreOperation"));
        await resultOf(watch("PostOperation"));
        expect(await resultOf({ action: "compare" })).toMatchObject({
            inputs: { before: expect.stringContaining("PreOperation") as string, after: expect.stringContaining("PostOperation") as string },
        });
    });

    test("says that nothing is different", async () => {
        connect();
        await resultOf(approve(SERVICE));
        await resultOf(approve(SERVICE));
        const { before, after, ...others } = (await resultOf({ action: "compare" })) as { before: object; after: object };
        expect([before, after]).toMatchObject([{ outcome: "completed" }, { outcome: "completed" }]);
        expect(others).toEqual({ sameWay: true });
    });

    test("needs two runs of the same target", async () => {
        connect();
        await resultOf(approve(FRAMEWORK));
        const { run } = (await resultOf({ action: "run", target: "con_PlanVisit", inputs: [{ name: "Account", value: CONTOSO }] })) as { run: number };
        expect(await errorOf({ action: "compare" })).toMatch(new RegExp(`no earlier run of the same target as run ${run}`));
        expect(await errorOf({ action: "compare", before: run - 1 })).toMatch(/con_ApproveOpportunity.*con_PlanVisit/);
        expect(await errorOf({ action: "compare", before: run })).toMatch(/same run/);
        expect(await errorOf({ action: "compare", before: 9999 })).toMatch(/These runs can be read/);
    });
});

describe("recording", () => {
    test("shows the steps up to the one that failed, and what each has set", async () => {
        connect();
        const { run } = (await resultOf(approve(FRAMEWORK))) as { run: number };
        const { shown, variables } = (await resultOf({ action: "recording", run, count: 3 })) as { shown: object[]; variables: object };
        expect(shown).toHaveLength(3);
        expect(shown.at(-1)).toMatchObject({
            line: 16,
            code: "var steps = value.Value > limit ? 2 : 1;",
            exceptions: [expect.stringMatching(/^System\.NullRef/)],
        });
        expect(variables).toMatchObject({ value: "null", limit: "50000" });
        const { shown: all } = (await resultOf({ action: "recording", run, count: 60 })) as { shown: Array<{ code?: string }> };
        expect(all.find(({ code }) => code?.startsWith("var value ="))).toMatchObject({ set: { value: "null" } });
        expect(all.find(({ code }) => code?.startsWith("var deal ="))).toMatchObject({ calls: [{ call: 0, does: "Retrieve opportunity" }] });
    });

    test("shows one call as a whole, of the last run without a number", async () => {
        connect();
        await resultOf(approve(FRAMEWORK));
        expect(await resultOf({ action: "recording", call: 1 })).toMatchObject({
            does: "RetrieveMultiple con_setting",
            request: expect.stringContaining("ApprovalLimit") as string,
            answer: expect.stringContaining("50000") as string,
        });
        expect(await errorOf({ action: "recording", call: 2 })).toMatch(/2 calls/);
        expect(await errorOf({ action: "recording", run: 999 })).toMatch(/These runs can be read/);
    });
});

describe("what keeps an AI from running anything", () => {
    test.each<[string, (world: FakeWorld) => void, RegExp]>([
        ["an environment that is not Dev", (world) => (world.environment.stage = "Production"), /Production.*only runs in Dev/],
        ["a missing helper", (world) => (world.helper = null), /Ask the user .*install the helper/],
        ["an older helper", (world) => (world.helper = "0.9.0.0"), /0\.9\.0\.0.*install the helper/],
        ["a newer helper", (world) => (world.helper = "9.0.0.0"), /9\.0\.0\.0.*update the tool/],
        [
            "a project that was never built",
            ({ files }) => files.delete("C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462\\Contoso.Sales.dll"),
            /no build yet\. Build it.*Sales\/bin/,
        ],
        ["the connection of another call", (world) => (world.environment = { ...world.environment, id: "other" }), /one call after the other/],
    ])("%s", async (_name, change, message) => {
        const { world } = connect(change);
        expect(await errorOf(approve(FRAMEWORK))).toMatch(message);
        expect(world.asked).toEqual([]);
    });

    test("a folder that is none, or not named from the root", async () => {
        connect();
        expect(await errorOf({ action: "list", folder: undefined })).toMatch(/folder is missing/);
        expect(await errorOf({ action: "list", folder: "Sales" })).toMatch(/not an absolute path/);
        expect(await errorOf({ action: "list", folder: "/does/not/exist" })).toMatch(/exist/);
    });

    test("no connection", async () => {
        expect(await call({ action: "list", folder: "/" })).toMatchObject({ status: "error", error: expect.stringMatching(/no connection/) as string });
    });
});

test("what the tool itself logs holds nothing the AI has written or read", async () => {
    connect();
    await resultOf(approve(FRAMEWORK));
    await call({ action: "Framework 2027" });
    expect(logs).toEqual([
        "Plugin Toolkit: run",
        "Plugin Toolkit: run ended with success",
        "Plugin Toolkit: (unknown)",
        "Plugin Toolkit: (unknown) ended with error",
    ]);
});

test("the declared contract names what the entry takes", async () => {
    const { invocation, agents } = JSON.parse(readFileSync("pptb.config.json", "utf8")) as {
        invocation: { prefill: { properties: Record<string, { enum?: string[]; description: string }> } };
        agents: { headlessEntry: string };
    };
    const { action, inputs, ...others } = invocation.prefill.properties;
    for (const name of Object.keys(others))
        expect(await call({ action: "list", [name]: null })).not.toMatchObject({ error: expect.stringContaining("has no") as string });
    expect(await call({})).toEqual({ status: "error", error: `action must be one of ${action!.enum!.join(", ")}.` });
    for (const type of INPUT_TYPES) expect(inputs!.description).toContain(type);
    expect(agents.headlessEntry).toBe("dist/headless.cjs");
});
