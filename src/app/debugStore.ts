/** A run on the computer of the user that stops where the user wants. There is one at a time. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { KnownBuild } from "../core/build";
import { startDebugging, type Breakpoint, type DebugSession, type Resume, type Stop } from "../core/debug";
import type { Recording } from "../core/recording";
import { readSources, type Source, type Target } from "../core/run";
import { failureOf, type Failure } from "./loadable";
import { sent, type Order, type RunState } from "./runStore";
import type { WorkspaceHost, WorkspaceState } from "./workspaceStore";

/** Where the code waits, with the files it went through. */
export interface Place extends Stop {
    target: Target;
    build: KnownBuild;
    sources: Record<string, Source>;
    /** How often the run has stopped so far. It is also what tells one stop from the next. */
    number: number;
    /** Exceptions the code has thrown since the stop before. They often are why it goes on somewhere else. */
    thrown: Recording["exceptions"];
}

export interface DebugState {
    phase: "off" | "starting" | "running" | "stopped";
    order: Order | null;
    at: number;
    /** The last one, also while the code runs on. */
    place: Place | null;
    failure: Failure | null;
    /** They stay for the next start, until the window closes. */
    breakpoints: Breakpoint[];
    start: (order: Order) => Promise<void>;
    resume: (how: Resume) => void;
    toggle: (breakpoint: Breakpoint) => void;
    /** Without a recording. */
    end: () => void;
}

interface Current {
    session?: DebugSession;
}

const isSame = (one: Breakpoint, other: Breakpoint) => one.file === other.file && one.line === other.line;

export function createDebugStore(
    host: Pick<WorkspaceHost, "files" | "actions" | "startLocal">,
    workspace: Pick<WorkspaceState, "refresh" | "checkHelper">,
    runs: StoreApi<RunState>,
): StoreApi<DebugState> {
    /** Of the run that is on its way. What comes from an earlier one is ignored. */
    let current: Current | null = null;
    return createStore<DebugState>((set, get) => ({
        phase: "off",
        order: null,
        at: 0,
        place: null,
        failure: null,
        breakpoints: [],
        async start(order) {
            if (current) return;
            const own: Current = {};
            current = own;
            const isWanted = () => current === own;
            const at = Date.now();
            set({ phase: "starting", order, at, place: null, failure: null });
            let stops = 0;
            let exceptions = 0;
            let sources: Record<string, Source> = {};
            const readNew = async (recording: Recording, build: KnownBuild) => {
                const steps = recording.steps.filter(({ file }) => !(file in sources));
                sources = { ...sources, ...(await readSources(host.files, { ...recording, steps }, build.builtAt)) };
                return sources;
            };
            try {
                const build = await workspace.refresh();
                const session = await startDebugging(host, { ...order, build, inputs: sent(order) }, get().breakpoints, (stop) => {
                    const number = ++stops;
                    const thrown = stop.recording.exceptions.slice(exceptions);
                    exceptions = stop.recording.exceptions.length;
                    void readNew(stop.recording, build).then((sources) => {
                        if (isWanted() && number === stops) set({ phase: "stopped", place: { ...stop, target: order.target, build, sources, number, thrown } });
                    });
                });
                own.session = session;
                // The user has ended it before it began.
                if (!isWanted()) return void session.end().catch(() => {});
                if (get().phase === "starting") set({ phase: "running" });
                const recording = await session.done;
                const read = await readNew(recording, build);
                if (!isWanted()) return;
                runs.getState().add({ ...order, keep: false, at, build, recording, sources: read, stops });
                get().end();
            } catch (error) {
                if (!isWanted()) return;
                get().end();
                set({ failure: failureOf(error) });
                // Somebody else may have removed or updated the helper.
                await workspace.checkHelper();
            }
        },
        resume(how) {
            if (get().phase !== "stopped") return;
            set({ phase: "running" });
            current?.session?.resume(how);
        },
        toggle(breakpoint) {
            const { breakpoints } = get();
            const others = breakpoints.filter((each) => !isSame(each, breakpoint));
            const changed = others.length < breakpoints.length ? others : [...breakpoints, breakpoint];
            set({ breakpoints: changed });
            current?.session?.stopAt(changed);
        },
        end() {
            const session = current?.session;
            current = null;
            set({ phase: "off", order: null, place: null });
            void session?.end().catch(() => {});
        },
    }));
}
