/** Waits for real calls of a step. Dataverse only records while the user waits, because that is a setting of the whole environment. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { checkCapture, endCapture, loadRealCallIds, loadRealCalls, startCapture, type RealCall } from "../core/capture";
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

const PAUSE_MS = 2_000;
const LONGEST_WAIT_MS = 10 * 60_000;
/** Trying again does not help: nothing is recorded any more. */
const GIVES_UP = new Set<Failure["reason"]>(["endedElsewhere", "noStep"]);
/** One after the other. */
const MOST_FAILURES = 3;

export function createCaptureStore(
    host: Pick<WorkspaceHost, "client" | "actions" | "localStore">,
    workspace: StoreApi<WorkspaceState>,
    /** The oldest first. */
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
    /** The calls of a step that was just opened, so that a wait does not ask for them again. */
    let listed: Promise<RealCall[]> | null = null;
    return createStore<CaptureState>((set, get) => {
        const load = async (step: string): Promise<RealCall[]> => {
            const calls = await within(QUERY_LIMIT_MS, loadRealCalls(host.client, step));
            const { calls: before } = get();
            // Trials of the user set the step off as well, and must not push out what is there.
            const known = before.status === "ready" ? before.value.filter(({ id }) => !calls.some((call) => call.id === id)) : [];
            if (get().step === step) set({ calls: { status: "ready", value: [...calls, ...known].sort((a, b) => b.at - a.at) } });
            return calls;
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
        /** Whether there are calls that were not there before. */
        const look = async (step: string, known: Set<string>): Promise<boolean> => {
            const ids = await within(QUERY_LIMIT_MS, loadRealCallIds(host.client, step));
            if (ids.every((id) => known.has(id))) return false;
            const added = (await load(step)).filter(({ id }) => !known.has(id));
            // Also those of trials, which are not among the calls.
            for (const id of [...ids, ...added.map(({ id }) => id)]) known.add(id);
            for (const call of added.reverse()) onCall(step, call);
            return added.length > 0;
        };
        const waitFor = async (step: string, wait: string) => {
            let until = Date.now() + LONGEST_WAIT_MS;
            const known = new Set((await (listed ?? load(step))).map(({ id }) => id));
            listed = null;
            if (get().phase !== "starting") return;
            await within(
                QUERY_LIMIT_MS,
                inTurn(() => startCapture(host, address(), step, wait)),
            );
            // That has put back whatever was left before.
            set({ leftOn: null });
            if (get().phase === "starting") set({ phase: "waiting" });
            for (let failures = 0; get().phase === "waiting";) {
                try {
                    if (await look(step, known)) until = Date.now() + LONGEST_WAIT_MS;
                    await within(QUERY_LIMIT_MS, checkCapture(host, address(), wait));
                    failures = 0;
                } catch (error) {
                    if (GIVES_UP.has(failureOf(error).reason) || ++failures === MOST_FAILURES) throw error;
                }
                if (Date.now() > until) return set({ isOver: get().step === step });
                await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
            }
        };
        return {
            step: null,
            calls: { status: "idle" },
            phase: "off",
            isClean: false,
            isOver: false,
            failure: null,
            leftOn: null,
            async open(step) {
                get().stop();
                set({ step, calls: { status: step ? "loading" : "idle" }, isOver: false, failure: null });
                listed = step ? load(step) : null;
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
