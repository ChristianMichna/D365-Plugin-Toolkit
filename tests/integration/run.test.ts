import { describe, expect, test, vi } from "vitest";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { createRunStore } from "../../src/app/runStore";
import { createWorkspaceStore } from "../../src/app/workspaceStore";
import { HELPER_VERSION, type Input } from "../../src/core/helper";
import { valuesByLine, variablesAt } from "../../src/core/recording";
import { targetsOf } from "../../src/core/run";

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

    test("knows the values before a line, the newest first, and what each line has set", async () => {
        const { start } = await openRuns();
        const { recording } = await start(CRASHING);
        const crash = recording.crash!.origin.step!;
        const variables = variablesAt(recording, crash);
        expect(variables.map(({ name, text, isNew }) => [name, text.split("\n")[0], isNew]).slice(0, 3)).toEqual([
            ["limit", "50000", true],
            ["value", "null", false],
            ["deal", `opportunity ${CRASHING}`, false],
        ]);
        const set = [...valuesByLine(recording, crash)].map(([line, values]) => [line, values.map(({ name }) => name)]);
        expect(set).toEqual([
            [10, ["target"]],
            [11, ["deal"]],
            [14, ["value"]],
            [15, ["limit"]],
        ]);
        // At an earlier step, the later ones are not known yet.
        const earlier = recording.steps.findIndex(({ line, method }) => method === "ApproveOpportunity.Run" && line === 14);
        expect([...valuesByLine(recording, earlier).keys()]).toEqual([10, 11]);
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
