import { describe, expect, test, vi } from "vitest";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { createRunStore } from "../../src/app/runStore";
import { createWorkspaceStore } from "../../src/app/workspaceStore";
import { HELPER_VERSION, type Input } from "../../src/core/helper";
import { variablesAt } from "../../src/core/recording";
import { findCode, targetsOf } from "../../src/core/run";

const CRASHING = "6f1c2a40-0000-4000-8000-000000009be2";
const WORKING = "6f1c2a40-0000-4000-8000-000000009be3";
const SOURCE = "C:\\Source\\Contoso\\Sales\\ApproveOpportunity.cs";

async function openRuns(change: (world: FakeWorld) => void = () => {}) {
    const world = demoWorld();
    world.helper = HELPER_VERSION;
    change(world);
    const host = createFakeHost(world);
    const workspace = createWorkspaceStore(host);
    await workspace.getState().open();
    await workspace.getState().chooseFolder();
    await vi.waitFor(() => expect(workspace.getState().callers.status).toBe("ready"));
    const store = createRunStore(host, workspace.getState());
    const { build, callers } = workspace.getState();
    if (build.status !== "ready" || callers.status !== "ready") throw new Error("not ready");
    const target = targetsOf(build.value, callers.value)[0]!;
    const input = (id: string): Input[] => [{ name: "Target", type: "EntityReference", table: "opportunity", value: id }];
    const start = async (id: string, keep = false) => {
        await store.getState().start({ target, inputs: input(id), record: null, keep });
        return store.getState().runs[0]!;
    };
    return { world, host, workspace, store, start };
}

test("sends the build with everything it needs, as a trial", async () => {
    const { world, start } = await openRuns();
    await start(CRASHING);
    expect(world.asked).toEqual([
        {
            helper: HELPER_VERSION,
            do: "run",
            assembly: btoa("Contoso.Sales"),
            symbols: btoa("symbols"),
            dependencies: [btoa("Contoso.Pricing")],
            className: "Contoso.Sales.ApproveOpportunity",
            step: null,
            message: "con_ApproveOpportunity",
            inputs: [{ name: "Target", type: "EntityReference", table: "opportunity", value: CRASHING }],
            call: null,
            keep: false,
        },
    ]);
});

describe("a recording", () => {
    test("leads to the line where it began to fail, not to the one that has reported it", async () => {
        const { start } = await openRuns();
        const { recording, sources } = await start(CRASHING);
        const { crash, steps } = recording;
        expect(crash?.message).toBe("The operation failed: Object reference not set to an instance of an object.");
        expect(crash?.origin.type).toBe("System.NullReferenceException");
        const step = steps[crash!.origin.step!]!;
        expect(step).toMatchObject({ method: "ApproveOpportunity.Run", file: SOURCE, line: 16 });
        expect(sources[SOURCE]?.lines[step.line - 1]).toContain("value.Value > limit");
        expect(recording.exceptions).toHaveLength(2);
    });

    test("knows the values before a line, the newest first", async () => {
        const { start } = await openRuns();
        const { recording } = await start(CRASHING);
        const crash = recording.crash!.origin.step!;
        const variables = variablesAt(recording, crash);
        expect(variables.map(({ name, text, isNew }) => [name, text.split("\n")[0], isNew]).slice(0, 3)).toEqual([
            ["limit", "50000", true],
            ["value", "null", false],
            ["deal", `opportunity ${CRASHING}`, false],
        ]);
    });

    test("names the line behind every call and trace, also of the method that was called", async () => {
        const { start } = await openRuns();
        const { recording } = await start(WORKING);
        const at = (step: number | null) => recording.steps[step!]!.line;
        expect(recording.crash).toBeNull();
        expect(recording.outputs).toEqual([{ name: "ApprovalCount", type: "int", text: "2" }]);
        expect(recording.calls.map(({ message, table, step }) => [message, table, at(step)])).toEqual([
            ["Retrieve", "opportunity", 11],
            ["RetrieveMultiple", "con_setting", 35],
            ["Create", "task", 20],
            ["Create", "task", 20],
        ]);
        expect(recording.traces.map(({ text, step }) => [text, at(step)])).toEqual([["2 approvals", 27]]);
    });
});

test("the data stays only when the user wants it to", async () => {
    const { store, start } = await openRuns();
    expect((await start(WORKING, true)).keep).toBe(true);
    expect((await start(WORKING)).keep).toBe(false);
    expect(store.getState().runs.map(({ id }) => id)).toEqual([2, 1]);
});

test("runs what is built last, and says that the code has changed since", async () => {
    const { world, start } = await openRuns();
    const dll = world.files.get("C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462\\Contoso.Sales.dll")!;
    dll.changedAt += 60_000;
    const first = await start(CRASHING);
    expect(first.build.builtAt).toBe(dll.changedAt);
    expect(first.sources[SOURCE]?.isNewer).toBe(false);
    world.files.get(SOURCE)!.changedAt = dll.changedAt + 1;
    expect((await start(CRASHING)).sources[SOURCE]?.isNewer).toBe(true);
});

test("finds the code of a class before anything has run", async () => {
    const { host, workspace, world } = await openRuns();
    const { build } = workspace.getState();
    if (build.status !== "ready") throw new Error("not ready");
    const found = await findCode(host.files, build.value, "Contoso.Sales.ApproveOpportunity");
    expect(found?.file).toBe(SOURCE);
    expect(found?.source.lines[5]).toContain("class ApproveOpportunity");
    expect(await findCode(host.files, build.value, "Contoso.Sales.Unknown")).toBeNull();
    // The same name can stand in another namespace, and a class inside of another one.
    const other = SOURCE.replace("ApproveOpportunity", "Approve");
    world.files.set(SOURCE.replace("ApproveOpportunity", "Steps"), { text: "namespace Contoso.Old;\nclass Outer { class Approve { } }", changedAt: 1 });
    world.files.set(other, { text: "// class Approve\nnamespace Contoso.Sales\n{\n    class Outer\n    {\n        class Approve { }\n    }\n}", changedAt: 1 });
    expect((await findCode(host.files, build.value, "Contoso.Sales.Outer+Approve"))?.file).toBe(other);
    expect((await findCode(host.files, build.value, "Contoso.Old.Outer+Approve"))?.file).toBe(SOURCE.replace("ApproveOpportunity", "Steps"));
});

test("real calls run one after the other, and only one the user waits for shows itself", async () => {
    const { world, store, start } = await openRuns();
    const { target } = await start(WORKING);
    const call = (id: string) => ({
        ...{ id, at: 0, message: "", table: null, save: "", depth: 1, error: null },
        recorded: btoa(JSON.stringify({ message: "con_ApproveOpportunity", inputs: [{ value: WORKING }] })),
    });
    let wanted = Infinity;
    const follow = (id: string, isAwaited = false) =>
        store.getState().follow({ target, inputs: [], record: null, call: call(id) }, { isWanted: () => wanted-- > 0, isAwaited: () => isAwaited });
    // The user starts one at the same time.
    const own = store.getState().start({ target, inputs: [], record: null, call: call("own"), keep: false });
    await Promise.all([own, follow("a"), follow("b")]);
    const runs = () => store.getState().runs.map(({ id, call, isNew = false }) => [call?.id, isNew, id === store.getState().shown[0]]);
    expect(runs()).toEqual([
        ["b", true, false],
        ["a", true, false],
        ["own", false, true],
        [undefined, false, false],
    ]);
    store.getState().show(store.getState().runs[1]!.id);
    expect(runs()[1]).toEqual(["a", false, true]);
    // The user looks at another class by now.
    await follow("c");
    expect(runs()[0]).toEqual(["c", true, false]);
    await follow("d", true);
    expect(runs()[0]).toEqual(["d", false, true]);
    expect(world.asked).toHaveLength(6);
    // Whoever has stopped waiting does not have to wait until all of them are through.
    wanted = 1;
    await Promise.all([follow("e"), follow("f")]);
    expect(world.asked).toHaveLength(7);
    expect(store.getState().current).toBeNull();
});

test("has a recording without the code when the tool cannot read it", async () => {
    const { world, start } = await openRuns();
    world.files.delete(SOURCE);
    const run = await start(CRASHING);
    expect(Object.keys(run.sources)).toEqual(["C:\\Source\\Contoso\\Sales\\PluginBase.cs"]);
    expect(run.recording.steps.length).toBeGreaterThan(5);
});

test("waits for the servers that still have the helper from before an update", async () => {
    vi.useFakeTimers();
    try {
        const { host, store, start } = await openRuns();
        const { execute } = host.actions;
        let old = 3;
        host.actions.execute = (...call) => (old-- > 0 ? Promise.reject(new Error("Error: PTK1-VERSION:0.9.0.0 (ISV)")) : execute(...call));
        const run = start(CRASHING);
        await vi.runAllTimersAsync();
        expect((await run).recording.crash).not.toBeNull();
        host.actions.execute = () => Promise.reject(new Error("PTK1-VERSION:0.9.0.0"));
        const never = start(CRASHING);
        await vi.runAllTimersAsync();
        await never;
        expect(store.getState().failure).toMatchObject({ reason: "switching" });
    } finally {
        vi.useRealTimers();
    }
});

test("an error of the helper itself is no recording", async () => {
    const { store, host, start } = await openRuns();
    host.actions.execute = () => Promise.reject(new Error("The PDB does not belong to this DLL. Build the project again."));
    await start(CRASHING);
    expect(store.getState()).toMatchObject({ runs: [], current: null, failure: { reason: "error", message: expect.stringContaining("PDB") as string } });
});
