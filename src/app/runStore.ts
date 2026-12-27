/** The runs of this window. They hold real data, so they are gone when the window closes. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { KnownBuild } from "../core/build";
import type { TypedInput } from "../core/inputs";
import type { DataverseActions, ProjectFiles } from "../core/ports";
import type { FoundRecord } from "../core/records";
import type { Recording } from "../core/recording";
import { prepare, readSources, runTarget, type Source, type Target } from "../core/run";
import { loaded, type Failure } from "./loadable";
import { RUN_LIMIT_MS } from "./within";

interface Order {
    target: Target;
    /** As the user has entered them. */
    inputs: TypedInput[];
    /** The one whose change sets a step off. */
    record: FoundRecord | null;
    /** The user wants to keep what the run writes. */
    keep: boolean;
}

export interface Run extends Order {
    id: number;
    at: number;
    build: KnownBuild;
    recording: Recording;
    sources: Record<string, Source>;
}

export interface RunState {
    /** The newest first. */
    runs: Run[];
    shown: number | null;
    /** An earlier run next to the one shown, to compare them. */
    comparedWith: number | null;
    /** On its way. */
    current: Order | null;
    /** Why the last one has no recording. */
    failure: (Failure & { mayHaveWritten: boolean }) | null;
    start: (order: Order) => Promise<void>;
    show: (id: number | null, comparedWith?: number) => void;
}

/** The runs before one that can be compared with it, the newest first. */
export const earlierRuns = (runs: Run[], { id, target }: Run): Run[] => {
    const callerOf = ({ step, className, api }: Target) => [className, api?.name, step?.id ?? step?.name].join(" ");
    return runs.filter((run) => run.id < id && callerOf(run.target) === callerOf(target));
};

/** Whether the step was registered in the same way, with the same images and configuration. */
export const isSameStep = (run: Run, other: Run): boolean => JSON.stringify(run.target.step) === JSON.stringify(other.target.step);

export const isSameInput = (run: Run, other: Run): boolean => JSON.stringify([run.inputs, run.record?.id]) === JSON.stringify([other.inputs, other.record?.id]);

interface Workspace {
    /** The build as it is now. */
    refresh: () => Promise<KnownBuild>;
    checkHelper: () => Promise<void>;
}

/** After these the run may have come to its end all the same. */
const UNKNOWN_END = new Set<Failure["reason"]>(["error", "incomplete", "timeLimit"]);

/** A recording takes some MB at most. */
const MOST_RUNS = 20;

export function createRunStore({ files, actions }: { files: ProjectFiles; actions: DataverseActions }, workspace: Workspace): StoreApi<RunState> {
    let last = 0;
    return createStore<RunState>((set, get) => ({
        runs: [],
        shown: null,
        comparedWith: null,
        current: null,
        failure: null,
        async start(order) {
            if (get().current) return;
            set({ current: order, failure: null });
            const work = async (): Promise<Run> => {
                const build = await workspace.refresh();
                const at = Date.now();
                const recording = await runTarget(
                    files,
                    actions,
                    build,
                    order.target,
                    prepare(order.target, order.inputs, order.record?.id ?? null).inputs,
                    order.keep,
                );
                return { ...order, id: ++last, at, build, recording, sources: await readSources(files, recording, build.builtAt) };
            };
            const run = await loaded(RUN_LIMIT_MS, work());
            if (run.status === "ready") set({ runs: [run.value, ...get().runs].slice(0, MOST_RUNS), shown: run.value.id, comparedWith: null });
            if (run.status === "failed") set({ failure: { ...run, mayHaveWritten: order.keep && UNKNOWN_END.has(run.reason) } });
            set({ current: null });
            // Somebody else may have removed or updated the helper.
            if (run.status === "failed") await workspace.checkHelper();
        },
        show: (id, comparedWith) => set({ shown: id, comparedWith: comparedWith ?? null, failure: null }),
    }));
}
