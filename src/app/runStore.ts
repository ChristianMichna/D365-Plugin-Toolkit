/** The runs of this window. They hold real data, so they are gone when the window closes. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { KnownBuild } from "../core/build";
import type { Input } from "../core/helper";
import type { DataverseActions, ProjectFiles } from "../core/ports";
import type { Recording } from "../core/recording";
import { readSources, runTarget, type Source, type Target } from "../core/run";
import { loaded, type Failure } from "./loadable";
import { RUN_LIMIT_MS } from "./within";

export interface Order {
    target: Target;
    inputs: Input[];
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
    /** On its way. */
    current: Order | null;
    /** Why the last one has no recording. */
    failure: Failure | null;
    start: (order: Order) => Promise<void>;
    show: (id: number | null) => void;
}

/** A recording takes some MB at most. */
const MOST_RUNS = 20;

export function createRunStore(
    { files, actions }: { files: ProjectFiles; actions: DataverseActions },
    refresh: () => Promise<KnownBuild | null>,
): StoreApi<RunState> {
    let last = 0;
    return createStore<RunState>((set, get) => ({
        runs: [],
        shown: null,
        current: null,
        failure: null,
        async start(order) {
            if (get().current) return;
            set({ current: order, failure: null });
            const work = async (): Promise<Run | null> => {
                const build = await refresh();
                if (!build) return null;
                const at = Date.now();
                const recording = await runTarget(files, actions, build, order.target, order.inputs, order.keep);
                return { ...order, id: ++last, at, build, recording, sources: await readSources(files, recording, build.builtAt) };
            };
            const run = await loaded(RUN_LIMIT_MS, work());
            if (run.status === "ready" && run.value) set({ runs: [run.value, ...get().runs].slice(0, MOST_RUNS), shown: run.value.id });
            if (run.status === "failed") set({ failure: run });
            set({ current: null });
        },
        show: (id) => set({ shown: id, failure: null }),
    }));
}
