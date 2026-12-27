/** A run on the computer of the user that stops where the user wants. There is one at a time. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { KnownBuild } from "../core/build";
import { asBuilt, isSameFile, startDebugging, type Breakpoint, type DebugSession, type Resume, type Stop } from "../core/debug";
import type { Recording } from "../core/recording";
import { readSources, type Source, type Target } from "../core/run";
import { failureOf } from "./loadable";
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
    /** The user has ended the last one before the code was through. With the time it was started. */
    ended: { target: Target; at: number } | null;
    /** They stay for the next start, until the window closes. */
    breakpoints: Breakpoint[];
    start: (order: Order) => Promise<void>;
    resume: (how: Resume) => void;
    toggle: (breakpoint: Breakpoint) => void;
    /** Without a recording. */
    end: () => void;
}

const isSame = (one: Breakpoint, other: Breakpoint) => isSameFile(one.file, other.file) && one.line === other.line;

export function createDebugStore(
    host: Pick<WorkspaceHost, "files" | "actions" | "startLocal">,
    workspace: Pick<WorkspaceState, "refresh" | "checkHelper">,
    runs: StoreApi<RunState>,
): StoreApi<DebugState> {
    /** Of the run that is on its way. What comes from an earlier one is ignored. */
    let current: { session?: DebugSession } | null = null;
    /** The last one that was started. PPTB runs one at a time, so it has to be gone before the next one. */
    let last: DebugSession | undefined;
    return createStore<DebugState>((set, get) => {
        /** Takes over how the build calls its files. Whether a breakpoint was not known to it before. */
        const learn = (recording: Recording): boolean => {
            const { breakpoints } = get();
            const known = asBuilt(breakpoints, recording);
            const isNew = known.some((each, index) => each !== breakpoints[index]);
            if (isNew) set({ breakpoints: known });
            return isNew;
        };
        const finish = () => {
            current = null;
            set({ phase: "off", order: null, place: null });
        };
        return {
            phase: "off",
            order: null,
            at: 0,
            place: null,
            ended: null,
            breakpoints: [],
            async start(order) {
                if (current) return;
                const own: { session?: DebugSession } = {};
                current = own;
                const isWanted = () => current === own;
                const at = Date.now();
                set({ phase: "starting", order, at, place: null, ended: null });
                runs.getState().fail(null);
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
                    const earlier = runs.getState().runs.find((run) => run.build.assembly === build.assembly);
                    if (earlier) learn(earlier.recording);
                    const goThrough = async (): Promise<Recording | null> => {
                        await last?.end();
                        if (!isWanted()) return null;
                        const session = startDebugging(host, { ...order, build, inputs: sent(order) }, get().breakpoints, {
                            onStart: () => isWanted() && set({ phase: "running" }),
                            onStop(stop) {
                                const number = ++stops;
                                const thrown = stop.recording.exceptions.slice(exceptions);
                                exceptions = stop.recording.exceptions.length;
                                if (learn(stop.recording)) own.session?.stopAt(get().breakpoints);
                                void readNew(stop.recording, build).then((sources) => {
                                    if (isWanted() && number === stops)
                                        set({ phase: "stopped", place: { ...stop, target: order.target, build, sources, number, thrown } });
                                });
                            },
                        });
                        own.session = last = session;
                        return session.done;
                    };
                    let recording = await goThrough();
                    // Only a recording says how the build calls its files. Without that the first run goes past every breakpoint, but nothing of it stays.
                    if (recording && learn(recording) && !stops) recording = await goThrough();
                    if (!recording) return;
                    const read = await readNew(recording, build);
                    if (!isWanted()) return;
                    finish();
                    runs.getState().add({ ...order, keep: false, at, build, recording, sources: read, stops });
                } catch (error) {
                    if (!isWanted()) return;
                    finish();
                    runs.getState().fail({ ...failureOf(error), target: order.target });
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
                const { order, at } = get();
                finish();
                if (!order) return;
                set({ ended: { target: order.target, at } });
                void session?.end().catch((error: unknown) => runs.getState().fail({ ...failureOf(error), target: order.target }));
            },
        };
    });
}
