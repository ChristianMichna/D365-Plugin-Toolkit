import { afterEach, expect, test, vi } from "vitest";
import { click, demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { createCaptureStore } from "../../src/app/captureStore";
import { HELPER_VERSION } from "../../src/core/helper";
import { createWorkspaceStore, type WorkspaceHost } from "../../src/app/workspaceStore";

const STEP = "6f1c2a40-0000-4000-8000-0000000057e0";

async function openWindow(host: WorkspaceHost, onCall: Parameters<typeof createCaptureStore>[2] = () => {}) {
    const workspace = createWorkspaceStore(host);
    await workspace.getState().open();
    return createCaptureStore(host, workspace, onCall);
}

async function openCapture(change: (world: FakeWorld) => void = () => {}) {
    const world = demoWorld();
    world.helper = HELPER_VERSION;
    change(world);
    const host = createFakeHost(world);
    /** What the calls that came in have ended with. */
    const came: Array<string | null> = [];
    const store = await openWindow(host, (step, { error }) => step === STEP && came.push(error));
    await store.getState().open(STEP);
    const settings = () => ({ log: world.plugintracelogsetting, isMarked: world.steps[0]!.enablepluginprofiler });
    /** What the helper has in the environment to listen. */
    const listening = () => ({
        steps: world.steps.filter(({ plugintypeid }) => plugintypeid.typename === "PluginToolkit.Listen").length,
        notes: world.notes.length,
    });
    const isWaiting = () => vi.waitFor(() => expect(store.getState().phase).toBe("waiting"));
    return { world, host, store, settings, listening, isWaiting, came };
}

afterEach(() => void vi.useRealTimers());

test("hands over each call that comes in until the user stops it, but none from before", async () => {
    vi.useFakeTimers();
    const { world, store, settings, isWaiting, came } = await openCapture((world) => {
        world.plugintracelogsetting = 2;
        world.steps[0]!.enablepluginprofiler = true;
        click(world, STEP, "From before.");
        world.plugintracelogsetting = 0;
        world.steps[0]!.enablepluginprofiler = false;
    });
    const done = store.getState().wait();
    await isWaiting();
    expect(settings()).toEqual({ log: 2, isMarked: true });
    // Not every server knows at once that it has to record. This one only logs the call.
    world.steps[0]!.enablepluginprofiler = false;
    click(world, STEP, "Not recorded.");
    world.steps[0]!.enablepluginprofiler = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(came).toEqual([]);
    click(world, STEP, "The phone number is not complete.");
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    click(world, STEP);
    // Each of them gives the user new time.
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(came).toEqual(["The phone number is not complete.", null]);
    expect(store.getState().phase).toBe("waiting");
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(store.getState().calls).toMatchObject({ value: [{ error: null }, { error: "The phone number is not complete." }, { error: "From before." }] });
});

test("a call that goes well is there long before Dataverse has logged it, and comes only once", async () => {
    vi.useFakeTimers();
    const { world, store, listening, isWaiting, came } = await openCapture((world) => (world.logsAfterMs = 20_000));
    const done = store.getState().wait();
    await isWaiting();
    click(world, STEP);
    // A refused one is taken back with everything it has written.
    click(world, STEP, "The phone number is not complete.");
    await vi.advanceTimersByTimeAsync(1000);
    expect(came).toEqual([null]);
    expect(store.getState().calls).toMatchObject({ value: [{ message: "Update", table: "account", depth: 1, error: null }] });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(came).toEqual([null, "The phone number is not complete."]);
    expect(store.getState().calls).toMatchObject({ value: [{}, {}] });
    expect(listening()).toEqual({ steps: 1, notes: 1 });
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(listening()).toEqual({ steps: 0, notes: 0 });
});

test("the log says later that an asynchronous call has failed", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting, came } = await openCapture((world) => (world.logsAfterMs = 20_000));
    void store.getState().wait();
    await isWaiting();
    click(world, STEP, "No task for it.", { isAsync: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.getState().calls).toMatchObject({ value: [{ error: null }] });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(store.getState().calls).toMatchObject({ value: [{ error: "No task for it." }] });
    expect(came).toEqual([null]);
});

test("a call comes again when another plug-in has changed its values after the helper has heard it", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting, came } = await openCapture((world) => (world.logsAfterMs = 20_000));
    void store.getState().wait();
    await isWaiting();
    click(world, STEP, null, { changedTo: "+49301234" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(came).toEqual([null]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(came).toEqual([null, null]);
    expect(store.getState().calls).toMatchObject({ value: [{ recorded: world.log[0]!.profile }] });
});

test("the log has the last word, also when the note of the helper comes after it", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting, came } = await openCapture();
    void store.getState().wait();
    await isWaiting();
    click(world, STEP, null, { changedTo: "+49301234" });
    const heard = world.notes.splice(0);
    await vi.advanceTimersByTimeAsync(1000);
    world.notes.push(...heard);
    await vi.advanceTimersByTimeAsync(1000);
    expect(came).toEqual([null]);
    expect(store.getState().calls).toMatchObject({ value: [{ recorded: world.log[0]!.profile }] });
});

test("an environment that refuses the notes of the helper still has its log", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting, came } = await openCapture((world) => Object.assign(world, { refusesNotes: true, logsAfterMs: 20_000 }));
    void store.getState().wait();
    await isWaiting();
    expect(store.getState().isListening).toBe(false);
    click(world, STEP);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(came).toEqual([null]);
});

test("the settings are back although a note cannot be deleted, and the next try deletes it", async () => {
    vi.useFakeTimers();
    const { world, host, store, settings, listening, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    click(world, STEP);
    const { remove } = host.actions;
    host.actions.remove = (table, id) => (table === "annotation" ? Promise.reject(new Error("You may not delete notes.")) : remove(table, id));
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(store.getState()).toMatchObject({ isClean: false, leftOn: { message: "You may not delete notes." } });
    host.actions.remove = remove;
    const restored = store.getState().restore();
    await vi.advanceTimersByTimeAsync(5000);
    await restored;
    expect(listening()).toEqual({ steps: 0, notes: 0 });
    expect(store.getState()).toMatchObject({ isClean: true, leftOn: null });
});

test("two windows that clean up at the same time do not alarm anybody", async () => {
    vi.useFakeTimers();
    const { world, host, store, listening, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    click(world, STEP);
    const { remove } = host.actions;
    // Another window is always a little faster.
    host.actions.remove = async (table, id) => {
        await remove(table, id);
        await remove(table, id);
    };
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(listening()).toEqual({ steps: 0, notes: 0 });
    expect(store.getState()).toMatchObject({ isClean: true, leftOn: null });
});

test("waits again after an answer that did not come", async () => {
    const { host, store, isWaiting, settings } = await openCapture();
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = () => Promise.reject(new Error("No answer."));
    await store.getState().open(STEP);
    host.client.getJson = getJson;
    void store.getState().wait();
    await isWaiting();
    store.getState().stop();
    await vi.waitFor(() => expect(settings()).toEqual({ log: 0, isMarked: false }), 5000);
});

test("changes nothing for a user who has left before the wait has begun", async () => {
    const { host, store } = await openCapture();
    const update = vi.spyOn(host.actions, "update");
    const getJson = host.client.getJson.bind(host.client);
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    host.client.getJson = (url) => answered.then(() => getJson(url));
    void store.getState().open(STEP);
    const done = store.getState().wait();
    await vi.waitFor(() => expect(store.getState().phase).toBe("starting"));
    void store.getState().open(null);
    answer();
    await done;
    expect(update).not.toHaveBeenCalled();
});

test("what a trial sets off itself is no real call, and gives no new time", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting, came } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    click(world, STEP);
    for (let minute = 0; minute < 11; minute++) {
        for (let trial = 0; trial < 10; trial++) click(world, STEP, null, { depth: 2, isOfTrial: true });
        await vi.advanceTimersByTimeAsync(60_000);
    }
    await done;
    expect(came).toEqual([null]);
    // The real one stays, although there are more of the others than the tool asks for.
    expect(store.getState()).toMatchObject({ isOver: true, calls: { value: [{ depth: 1 }] } });
});

test("waits again after the settings of the wait before are back, but not when the user has left", async () => {
    vi.useFakeTimers();
    const { store, settings, isWaiting } = await openCapture();
    void store.getState().wait();
    await isWaiting();
    store.getState().stop();
    const again = store.getState().wait();
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.getState().phase).toBe("waiting");
    store.getState().stop();
    void store.getState().wait();
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await again;
    expect(store.getState().phase).toBe("off");
    expect(settings()).toEqual({ log: 0, isMarked: false });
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
    const { world, host, store, settings, listening, isWaiting } = await openCapture((world) => (world.plugintracelogsetting = 1));
    void store.getState().wait();
    await isWaiting();
    click(world, STEP);
    expect(listening()).toEqual({ steps: 1, notes: 1 });
    const next = await openWindow(host);
    await next.getState().restore();
    expect(settings()).toEqual({ log: 1, isMarked: false });
    expect(listening()).toEqual({ steps: 0, notes: 0 });
});

test("leaves the wait of somebody else alone after an update of the tool", async () => {
    const { host, store, listening, isWaiting } = await openCapture();
    void store.getState().wait();
    await isWaiting();
    // Versions before did not listen, so what they have noted names no listener.
    const colleague = { ...host, localStore: createFakeHost().localStore };
    const ofBefore = { id: null, at: 0, isSettled: true, step: STEP, isMarked: true, organization: "", setting: 2 };
    await colleague.localStore.set("capture|https://contoso.example", ofBefore);
    const window = await openWindow(colleague);
    await window.getState().restore();
    expect(await colleague.localStore.get("capture|https://contoso.example")).toBeNull();
    expect(listening()).toMatchObject({ steps: 1 });
});

test.each(["sdkmessageprocessingstep", "organization"])("puts everything back when Dataverse changes the %s only after the tool has given up", async (slow) => {
    vi.useFakeTimers();
    const { host, store, settings } = await openCapture();
    const { update } = host.actions;
    let isSlow = true;
    host.actions.update = async (table, ...change) => {
        if (table === slow && isSlow) {
            isSlow = false;
            await new Promise((resolve) => setTimeout(resolve, 70_000));
        }
        return update(table, ...change);
    };
    const done = store.getState().wait();
    await vi.advanceTimersByTimeAsync(65_000);
    await done;
    expect(store.getState()).toMatchObject({ phase: "off", failure: { reason: "timeLimit" }, leftOn: { reason: "timeLimit" } });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(store.getState().leftOn).toBeNull();
});

test.each(["sdkmessageprocessingstep", "organization"])("puts everything back when another window opens while Dataverse still changes the %s", async (slow) => {
    vi.useFakeTimers();
    const { host, store, settings } = await openCapture();
    const { update } = host.actions;
    let isSlow = true;
    host.actions.update = async (table, ...change) => {
        if (table === slow && isSlow) {
            isSlow = false;
            await new Promise((resolve) => setTimeout(resolve, 5000));
        }
        return update(table, ...change);
    };
    const done = store.getState().wait();
    await vi.advanceTimersByTimeAsync(2000);
    const other = await openWindow(host);
    await other.getState().restore();
    // It cannot know what is still to come, and does not start a wait on top of it.
    expect(other.getState().leftOn).toMatchObject({ reason: "unsettled" });
    await other.getState().open(STEP);
    await other.getState().wait();
    expect(other.getState()).toMatchObject({ phase: "off", failure: { reason: "unsettled" } });
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(store.getState()).toMatchObject({ phase: "off", failure: { reason: "endedElsewhere" } });
    expect(settings()).toEqual({ log: 0, isMarked: false });
    await other.getState().restore();
    expect(other.getState().leftOn).toBeNull();
});

test("looks again when a window was closed while Dataverse still changed the settings", async () => {
    vi.useFakeTimers();
    const { host, store, settings } = await openCapture();
    const { update } = host.actions;
    let isClosed = false;
    host.actions.update = async (table, ...change) => {
        const isLastOfClosed = table === "organization" && !isClosed;
        if (isLastOfClosed) await new Promise((resolve) => setTimeout(resolve, 5000));
        await update(table, ...change);
        // Its window does not live to see the answer.
        if (isLastOfClosed) await new Promise(() => {});
    };
    void store.getState().wait();
    await vi.advanceTimersByTimeAsync(2000);
    isClosed = true;
    const next = await openWindow(host);
    await next.getState().restore();
    expect(next.getState().leftOn).toMatchObject({ reason: "unsettled" });
    await vi.advanceTimersByTimeAsync(7 * 60_000);
    expect(settings()).toEqual({ log: 2, isMarked: false });
    await next.getState().restore();
    expect(next.getState().leftOn).toBeNull();
    expect(settings()).toEqual({ log: 0, isMarked: false });
});

test("keeps the warning while the settings are not back, whatever the user tries next", async () => {
    const { host, store, settings, isWaiting } = await openCapture();
    void store.getState().wait();
    await isWaiting();
    const next = await openWindow(host);
    const { update } = host.actions;
    host.actions.update = () => Promise.reject(new Error("No answer."));
    await next.getState().restore();
    await next.getState().open(STEP);
    await next.getState().wait();
    expect(settings()).toEqual({ log: 2, isMarked: true });
    expect(next.getState()).toMatchObject({ phase: "off", failure: { message: "No answer." }, leftOn: { message: "No answer." } });
    host.actions.update = update;
    await next.getState().restore();
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(next.getState()).toMatchObject({ leftOn: null, isClean: true });
});

test("puts its own half of a start back when the user tries again", async () => {
    const { host, store, settings } = await openCapture();
    const { update } = host.actions;
    let isMarked = false;
    host.actions.update = (...change) => {
        if (isMarked) return Promise.reject(new Error("No answer."));
        isMarked = true;
        return update(...change);
    };
    await store.getState().wait();
    expect(settings()).toEqual({ log: 0, isMarked: true });
    expect(store.getState().leftOn).toMatchObject({ message: "No answer." });
    host.actions.update = update;
    await store.getState().restore();
    expect(settings()).toEqual({ log: 0, isMarked: false });
    expect(store.getState().leftOn).toBeNull();
});

test("ends the wait when the step is not recorded any more, or is gone", async () => {
    vi.useFakeTimers();
    const { world, store, isWaiting } = await openCapture((world) => (world.plugintracelogsetting = 2));
    let done = store.getState().wait();
    await isWaiting();
    world.steps[0]!.enablepluginprofiler = false;
    await vi.advanceTimersByTimeAsync(6000);
    await done;
    expect(store.getState().failure).toMatchObject({ reason: "endedElsewhere" });
    done = store.getState().wait();
    await isWaiting();
    world.steps.shift();
    await vi.advanceTimersByTimeAsync(6000);
    await done;
    expect(store.getState().failure).toMatchObject({ reason: "noStep" });
});

test("does not say that the settings are back when only an earlier try has put them back", async () => {
    vi.useFakeTimers();
    const { world, host, store, isWaiting } = await openCapture();
    const restored = store.getState().restore();
    const done = store.getState().wait();
    await isWaiting();
    await restored;
    host.actions.update = () => Promise.reject(new Error("No answer."));
    click(world, STEP);
    await vi.advanceTimersByTimeAsync(3000);
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(store.getState()).toMatchObject({ leftOn: { message: "No answer." } });
});

test("does not say so either when the settings are now those of another window", async () => {
    vi.useFakeTimers();
    const { host, store, settings, isWaiting } = await openCapture();
    const restored = store.getState().restore();
    const done = store.getState().wait();
    await isWaiting();
    await restored;
    const other = await openWindow(host);
    await other.getState().open(STEP);
    void other.getState().wait();
    await vi.waitFor(() => expect(other.getState().phase).toBe("waiting"));
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(settings()).toEqual({ log: 2, isMarked: true });
    expect(store.getState()).toMatchObject({ phase: "off" });
});

test("a step that somebody else has marked stays so", async () => {
    const { store, settings, isWaiting } = await openCapture((world) => (world.steps[0]!.enablepluginprofiler = true));
    const done = store.getState().wait();
    await isWaiting();
    store.getState().stop();
    await done;
    expect(settings()).toEqual({ log: 0, isMarked: true });
});

test("a window says so when another one ends its wait, and leaves the wait of that one alone", async () => {
    vi.useFakeTimers();
    const { host, store, settings, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    const other = await openWindow(host);
    await other.getState().restore();
    await other.getState().open(STEP);
    const othersDone = other.getState().wait();
    await vi.advanceTimersByTimeAsync(5000);
    await done;
    expect(store.getState()).toMatchObject({ phase: "off", failure: { reason: "endedElsewhere" } });
    expect(other.getState().phase).toBe("waiting");
    expect(settings()).toEqual({ log: 2, isMarked: true });
    other.getState().stop();
    await vi.advanceTimersByTimeAsync(5000);
    await othersDone;
    expect(settings()).toEqual({ log: 0, isMarked: false });
});

test("a query without an answer now and then does not end the wait", async () => {
    vi.useFakeTimers();
    const { world, host, store, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    const getJson = vi.spyOn(host.client, "getJson");
    for (let times = 0; times < 4; times++) {
        getJson.mockRejectedValueOnce(new Error("No answer."));
        await vi.advanceTimersByTimeAsync(5000);
    }
    expect(store.getState()).toMatchObject({ phase: "waiting", failure: null });
    click(world, STEP);
    await vi.advanceTimersByTimeAsync(3000);
    store.getState().stop();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(store.getState()).toMatchObject({ failure: null, calls: { value: [{}] } });
});

test("a setting somebody else has changed in the meantime stays", async () => {
    vi.useFakeTimers();
    const { world, store, settings, isWaiting } = await openCapture();
    const done = store.getState().wait();
    await isWaiting();
    world.plugintracelogsetting = 1;
    await vi.advanceTimersByTimeAsync(6000);
    await done;
    expect(store.getState().failure).toMatchObject({ reason: "endedElsewhere" });
    expect(settings()).toEqual({ log: 1, isMarked: false });
});

test("does not touch a step of a managed solution", async () => {
    const { store, settings } = await openCapture((world) => (world.steps[0]!.ismanaged = true));
    await store.getState().wait();
    expect(store.getState()).toMatchObject({ phase: "off", failure: { reason: "managed" } });
    expect(settings()).toEqual({ log: 0, isMarked: false });
});
