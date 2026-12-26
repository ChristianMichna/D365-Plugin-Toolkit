/** What an AI gets: the entry PPTB calls, and the contract declared for it (pptb.config.json). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { INPUT_TYPES } from "../../src/core/helper";
import { call, connect, disconnect, errorOf, logs, resultOf } from "../support/agent";

const FRAMEWORK = "6f1c2a40-0000-4000-8000-000000009be2";
const SERVICE = "6f1c2a40-0000-4000-8000-000000009be3";
const approve = (value: unknown) => ({ action: "run", target: "con_ApproveOpportunity", inputs: [{ name: "Target", value }] });

const without = (api: string) => (world: FakeWorld) => (world.customApis = world.customApis.filter(({ uniquename }) => uniquename !== api));

afterEach(disconnect);

describe("list", () => {
    test("names what can be run and what it needs", async () => {
        connect(without("con_PlanVisit"));
        expect(await resultOf({ action: "list" })).toEqual({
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
            { name: "IsUrgent", type: "Boolean", value: false },
            { name: "Tags", type: "StringArray", value: ["a", "b"] },
            { name: "Visit", type: "Entity", table: "task", columns: [{ name: "prioritycode", type: "Picklist", value: 2 }] },
        ];
        await resultOf({ action: "run", target: "PlanVisit", inputs });
        expect(world.asked).toMatchObject([
            {
                className: "Contoso.Sales.PlanVisit",
                inputs: [
                    { name: "Limit", value: "1.234" },
                    { name: "IsUrgent", value: "false" },
                    { name: "Tags", items: [{ value: "a" }, { value: "b" }] },
                    { name: "Visit", table: "task", items: [{ name: "prioritycode", type: "Picklist", value: "2" }] },
                ],
            },
        ]);
    });

    test.each([
        [{ target: "con_Nothing" }, /con_ApproveOpportunity, con_PlanVisit/],
        [{ inputs: [] }, /Target needs a value/],
        [{ inputs: [{ name: "Target", value: "Contoso" }] }, /Target must be the complete id/],
        [{ inputs: [{ name: "target", value: FRAMEWORK }] }, /no input "target".*Target, Comment/],
        [{ inputs: [{ name: "Target", value: { id: FRAMEWORK } }] }, /Target: value must be a text/],
        [{ inputs: "Target" }, /inputs must be a list/],
    ])("says what is wrong with %j", async (part, message) => {
        const { world } = connect();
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
        ["a project that was never built", ({ files }) => files.delete("C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462\\Contoso.Sales.dll"), /bin/],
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

test("the log of PPTB holds nothing the AI has written or read", async () => {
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
    const { action, inputs } = invocation.prefill.properties;
    expect(await call({})).toEqual({ status: "error", error: `action must be one of ${action!.enum!.join(", ")}.` });
    for (const type of INPUT_TYPES) expect(inputs!.description).toContain(type);
    expect(agents.headlessEntry).toBe("dist/headless.cjs");
});
