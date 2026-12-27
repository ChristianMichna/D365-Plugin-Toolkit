/** Waits for a real call of a step. Dataverse only records while the user waits, because that is a setting of the whole environment. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { endCapture, loadRealCalls, startCapture, type RealCall } from "../core/capture";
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
    /** The tool has waited, and the settings of the environment are as before. */
    isBack: boolean;
    /** Nobody has set the step off for so long that the tool has given up. */
    isOver: boolean;
    /** Why there is nothing to wait for. */
    failure: Failure | null;
    /** Why the settings of the environment are not back yet. */
    leftOn: Failure | null;
    /** Shows the calls of another step. */
    open: (step: string) => Promise<void>;
    /** Until the next call is there. */
    wait: () => Promise<void>;
    stop: () => void;
    /** Puts back what a window that was closed has left, or a try that has failed. */
    restore: () => Promise<void>;
}

const PAUSE_MS = 2_000;
const LONGEST_WAIT_MS = 10 * 60_000;

export function createCaptureStore(
    host: Pick<WorkspaceHost, "client" | "actions" | "localStore">,
    workspace: StoreApi<WorkspaceState>,
): StoreApi<CaptureState> {
    /** The settings are changed by one after the other. */
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = (work: () => Promise<void>): Promise<void> => {
        const done = last.then(() => within(QUERY_LIMIT_MS, work()));
        last = done.catch(() => {});
        return done;
    };
    const address = (): string => {
        const { place } = workspace.getState();
        return (place.status === "ready" && place.value.environment?.address) || "";
    };
    return createStore<CaptureState>((set, get) => {
        const load = async (step: string): Promise<RealCall[]> => {
            const calls = await within(QUERY_LIMIT_MS, loadRealCalls(host.client, step));
            if (get().step === step) set({ calls: { status: "ready", value: calls } });
            return calls;
        };
        const waitFor = async (step: string) => {
            const until = Date.now() + LONGEST_WAIT_MS;
            const known = new Set((await load(step)).map(({ id }) => id));
            await inTurn(() => startCapture(host, address(), step));
            if (get().phase === "starting") set({ phase: "waiting" });
            while (get().phase === "waiting") {
                if ((await load(step)).some(({ id }) => !known.has(id))) return;
                if (Date.now() > until) return set({ isOver: true });
                await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
            }
        };
        return {
            step: null,
            calls: { status: "idle" },
            phase: "off",
            isBack: false,
            isOver: false,
            failure: null,
            leftOn: null,
            async open(step) {
                get().stop();
                set({ step, calls: { status: "loading" }, isBack: false, isOver: false, failure: null });
                const calls = await loaded(QUERY_LIMIT_MS, load(step));
                if (calls.status === "failed" && get().step === step) set({ calls });
            },
            async wait() {
                const { step, phase } = get();
                if (!step || phase !== "off") return;
                set({ phase: "starting", isBack: false, isOver: false, failure: null });
                await waitFor(step).catch((error: unknown) => set({ failure: failureOf(error) }));
                set({ phase: "ending" });
                await get().restore();
                set({ phase: "off", isBack: get().leftOn === null && get().step === step });
            },
            stop() {
                if (get().phase !== "off") set({ phase: "ending" });
            },
            async restore() {
                const done = await loaded(
                    2 * QUERY_LIMIT_MS,
                    inTurn(() => endCapture(host, address())),
                );
                set({ leftOn: done.status === "failed" ? done : null });
            },
        };
    });
}
