/** Waits for real calls of a step. Dataverse only records while the user waits, because that is a setting of the whole environment. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { checkCapture, endCapture, loadRealCalls, newestFirst, startCapture, type RealCall } from "../core/capture";
import { hasSameValues } from "../core/recordedCall";
import { failureOf, loaded, type Failure, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS, within } from "./within";
import type { WorkspaceHost, WorkspaceState } from "./workspaceStore";

export interface CaptureState {
    /** The id of the one in view. */
    step: string | null;
    /** What Dataverse has recorded of it, the newest first. */
    calls: Loadable<RealCall[]>;
    /** Whether Dataverse records, or the way there and back. */
    phase: "off" | "starting" | "waiting" | "ending";
    /** The helper listens along, so that a call is there within seconds. */
    isListening: boolean;
    /** Nothing of this tool is on in the environment, as far as its notes on this computer say. */
    isClean: boolean;
    /** Nobody has set the step off for so long that the tool does not wait any more. */
    isOver: boolean;
    /** Why there is nothing to wait for. */
    failure: Failure | null;
    /** Why the settings of the environment are not back yet. */
    leftOn: Failure | null;
    /** Shows the calls of a step. Null when the user looks at something else, which ends the wait. */
    open: (step: string | null) => Promise<void>;
    /** Until the user stops it, or nothing comes any more. */
    wait: () => Promise<void>;
    stop: () => void;
    /** Puts back what a window that was closed has left, or a try that has failed. */
    restore: () => Promise<void>;
}

const PAUSE_MS = 500;
/** For an environment that does not answer. */
const LONG_PAUSE_MS = 2_000;
/** Whether the settings are still on. */
const CHECK_MS = 5_000;
const LONGEST_WAIT_MS = 10 * 60_000;
/** Trying again does not help: nothing is recorded any more. */
const GIVES_UP = new Set<Failure["reason"]>(["endedElsewhere", "noStep"]);
/** One after the other. */
const MOST_FAILURES = 3;

export function createCaptureStore(
    host: Pick<WorkspaceHost, "client" | "actions" | "localStore">,
    workspace: StoreApi<WorkspaceState>,
    /** The oldest first. A call comes once more when other plug-ins have changed its values after the helper has heard it. */
    onCall: (step: string, call: RealCall) => void,
): StoreApi<CaptureState> {
    /** The wait before, until the settings are back. */
    let ended: Promise<void> = Promise.resolve();
    /** How often a wait was asked for or ended. Only the last word counts. */
    let turn = 0;
    /** The settings are changed by one after the other. Whoever is out of patience does not end the change before. */
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
        const done = last.then(work);
        last = done.catch(() => {});
        return done;
    };
    const address = (): string => {
        const { place } = workspace.getState();
        return (place.status === "ready" && place.value.environment?.address) || "";
    };
    /** The rows of the step in view that the tool has read. */
    let known = new Set<string>();
    /** The first look at a step that was just opened, so that a wait does not look again. */
    let listed: Promise<unknown> | null = null;
    return createStore<CaptureState>((set, get) => {
        /** @returns The calls that were not there before, or with other values, the oldest first. */
        const look = async (step: string, wait: string | null): Promise<RealCall[]> => {
            const own = known;
            const { rows, calls: found } = await within(QUERY_LIMIT_MS, loadRealCalls(host.client, step, wait, own));
            for (const row of rows) own.add(row);
            if (own !== known) return [];
            const { calls: before } = get();
            const old = before.status === "ready" ? before.value : [];
            // The log has the last word, also when the note of the helper comes after it.
            const calls = found.filter(({ id, isLogged }) => isLogged || !old.some((call) => call.id === id && call.isLogged));
            const kept = old.filter(({ id }) => !calls.some((call) => call.id === id));
            if (calls.length || before.status !== "ready") set({ calls: { status: "ready", value: newestFirst([...calls, ...kept]) } });
            return calls.filter(({ id, recorded }) => !old.some((call) => call.id === id && hasSameValues(call.recorded, recorded))).reverse();
        };
        const putBack = async (id?: string) => {
            const done = inTurn(() => endCapture(host, address(), id));
            // Also when that is only after the time limit.
            void done.then(
                (isClean) => set(isClean ? { isClean, leftOn: null } : { isClean }),
                () => {},
            );
            const state = await loaded(QUERY_LIMIT_MS, done);
            if (state.status === "failed") set({ leftOn: state, isClean: false });
        };
        const waitFor = async (step: string, wait: string) => {
            let until = Date.now() + LONGEST_WAIT_MS;
            await (listed ?? look(step, null));
            listed = null;
            if (get().phase !== "starting") return;
            const isListening = await within(
                QUERY_LIMIT_MS,
                inTurn(() => startCapture(host, address(), step, wait)),
            );
            // That has put back whatever was left before.
            set({ leftOn: null, isListening });
            if (get().phase === "starting") set({ phase: "waiting" });
            for (let failures = 0, checked = 0; get().phase === "waiting";) {
                try {
                    const added = await look(step, wait);
                    if (added.length) until = Date.now() + LONGEST_WAIT_MS;
                    for (const call of added) onCall(step, call);
                    if (Date.now() - checked >= CHECK_MS) {
                        await within(QUERY_LIMIT_MS, checkCapture(host, address(), wait));
                        checked = Date.now();
                    }
                    failures = 0;
                } catch (error) {
                    if (GIVES_UP.has(failureOf(error).reason) || ++failures === MOST_FAILURES) throw error;
                }
                if (Date.now() > until) return set({ isOver: get().step === step });
                await new Promise((resolve) => setTimeout(resolve, failures ? LONG_PAUSE_MS : PAUSE_MS));
            }
        };
        return {
            step: null,
            calls: { status: "idle" },
            phase: "off",
            isListening: false,
            isClean: false,
            isOver: false,
            failure: null,
            leftOn: null,
            async open(step) {
                get().stop();
                set({ step, calls: { status: step ? "loading" : "idle" }, isOver: false, failure: null });
                known = new Set();
                listed = step ? look(step, null) : null;
                if (!listed) return;
                const own = listed;
                const calls = await loaded(QUERY_LIMIT_MS, own);
                if (calls.status !== "failed") return;
                // The next wait asks again.
                if (listed === own) listed = null;
                if (get().step === step) set({ calls });
            },
            async wait() {
                const { step, phase } = get();
                if (!step || phase === "starting" || phase === "waiting") return;
                const own = ++turn;
                await ended;
                if (own !== turn) return;
                const work = async () => {
                    set({ phase: "starting", isClean: false, isOver: false, failure: null });
                    const wait = crypto.randomUUID();
                    await waitFor(step, wait).catch((error: unknown) => get().step === step && set({ failure: failureOf(error) }));
                    set({ phase: "ending" });
                    await putBack(wait);
                    set({ phase: "off" });
                };
                await (ended = work());
            },
            stop() {
                turn++;
                if (get().phase !== "off") set({ phase: "ending" });
            },
            restore: () => putBack(),
        };
    });
}
