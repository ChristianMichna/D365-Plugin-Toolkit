import { afterEach, expect, test, vi } from "vitest";
import { click, demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { createCaptureStore } from "../../src/app/captureStore";
import { createWorkspaceStore, type WorkspaceHost } from "../../src/app/workspaceStore";

const STEP = "6f1c2a40-0000-4000-8000-0000000057e0";

async function openWindow(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    await workspace.getState().open();
    return createCaptureStore(host, workspace);
}

async function openCapture(change: (world: FakeWorld) => void = () => {}) {
    const world = demoWorld();
    change(world);
    const host = createFakeHost(world);
    const store = await openWindow(host);
    await store.getState().open(STEP);
    const settings = () => ({ log: world.plugintracelogsetting, isMarked: world.steps[0]!.enablepluginprofiler });
    const isWaiting = () => vi.waitFor(() => expect(store.getState().phase).toBe("waiting"));
    return { world, host, store, settings, isWaiting };
}

afterEach(() => void vi.useRealTimers());

test("records only until the next call is there, which stands before the earlier ones", async () => {
    vi.useFakeTimers();
    const { world, store, settings, isWaiting } = await openCapture((world) => {
        world.plugintracelogsetting = 2;
        world.steps[0]!.enablepluginprofiler = true;
        click(world, STEP);
        world.plugintracelogsetting = 0;
        world.steps[0]!.enablepluginprofiler = false;
    });
    const done = store.getState().wait();
    await isWaiting();
    expect(settings()).toEqual({ log: 2, isMarked: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().phase).toBe("waiting");
    click(world, STEP, "The phone number is not complete.");
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(store.getState().calls).toMatchObject({ value: [{ message: "Update", error: "The phone number is not complete." }, { error: null }] });
});

test("gives up after ten minutes and puts the settings back", async () => {
    vi.useFakeTimers();
    const { store, settings } = await openCapture();
    const done = store.getState().wait();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(store.getState().phase).toBe("waiting");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await done;
    expect(store.getState()).toMatchObject({ phase: "off", isOver: true });
    expect(settings()).toEqual({ log: 0, isMarked: false });
});

test("the next window puts back what a closed one has left on", async () => {
    const { host, store, settings, isWaiting } = await openCapture((world) => (world.plugintracelogsetting = 1));
    void store.getState().wait();
    await isWaiting();
    const next = await openWindow(host);
    await next.getState().restore();
    expect(settings()).toEqual({ log: 1, isMarked: false });
});

test("a setting somebody else has changed in the meantime stays", async () => {
    const { world, store, settings, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    world.plugintracelogsetting = 1;
    store.getState().stop();
    await done;
    expect(settings()).toEqual({ log: 1, isMarked: false });
});

test("does not touch a step of a managed solution", async () => {
    const { store, settings } = await openCapture((world) => (world.steps[0]!.ismanaged = true));
    await store.getState().wait();
    expect(store.getState()).toMatchObject({ phase: "off", failure: { reason: "managed" } });
    expect(settings()).toEqual({ log: 0, isMarked: false });
});
