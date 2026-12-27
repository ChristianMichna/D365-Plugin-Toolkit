/** The runs of this window. They hold real data, so they are gone when the window closes. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { RealCall } from "../core/capture";
import type { KnownBuild } from "../core/build";
import { outcomeOf, type Outcome } from "../core/outcome";
import type { Input } from "../core/helper";
import type { TypedInput } from "../core/inputs";
import type { DataverseActions, ProjectFiles } from "../core/ports";
import type { FoundRecord } from "../core/records";
import type { Recording } from "../core/recording";
import { idOf, newerFiles, prepare, readSources, runTarget, type Source, type Target } from "../core/run";
import { triggerOf, type PluginStep } from "../core/steps";
import { loaded, type Failure, type Loadable } from "./loadable";
import { RUN_LIMIT_MS } from "./within";

export interface Order {
    target: Target;
    /** As the user has entered them. */
    inputs: TypedInput[];
    /** The one whose change sets a step off. */
    record: FoundRecord | null;
    /** What sets a step off instead of the inputs and the record. */
    call?: RealCall | null;
    /** The user wants to keep what the run writes. */
    keep: boolean;
}

export interface Run extends Order {
    id: number;
    /** A real call has set it off, and the user has not looked at it yet. */
    isNew?: boolean;
    at: number;
    build: KnownBuild;
    recording: Recording;
    sources: Record<string, Source>;
    /** How often it has stopped on the computer of the user. Null for a run in the environment. */
    stops: number | null;
    /** It went past the breakpoints, because only its recording says how the build spells its files. The next one stops. */
    isBlind?: boolean;
}

/** What became of the last try to run something. */
export interface Attempt {
    at: number;
    /** As it was registered. */
    step: PluginStep | null;
    /** Of the build. Null when there was none to run. */
    builtAt: number | null;
    run: number | null;
    outcome: Outcome | null;
    failure: Failure | null;
    /** The files the run went through that were written after the build. */
    newer: string[];
}

export interface FailedStart extends Failure {
    /** Its inputs, because it says nothing of others. */
    order: Omit<Order, "keep">;
    /** The code may have run all the same, and was told to keep its data. */
    mayHaveWritten: boolean;
}

interface Follower {
    /** Whether the user still waits for calls, asked when its turn has come. */
    isWanted: () => boolean;
    /** Whether the run shows itself. Otherwise it is only marked as new. */
    isAwaited: () => boolean;
}

export interface RunState {
    /** The newest first. */
    runs: Run[];
    /** Those the user has looked at, the last one first. A class shows the first one of its own, so that a run of another class changes nothing there. */
    shown: number[];
    /** An earlier run next to one of them. */
    compared: { run: number; before: number } | null;
    /** On its way. */
    current: Order | null;
    /** Whether that one will be shown once it is done, because the user has started it. */
    isAwaited: boolean;
    /** Why the last one the user has started has no recording. It stays until the next one, or until they choose another run. */
    failure: FailedStart | null;
    /** By `orderKey`. They stay when the recordings are too many to keep. */
    attempts: Record<string, Attempt>;
    start: (order: Order) => Promise<void>;
    /** One after the other, each as a trial, without showing them. */
    startAll: (orders: Array<Omit<Order, "keep">>) => Promise<void>;
    /** Runs what a real call has handed over, after what is on its way. */
    follow: (order: Omit<Order, "keep">, by: Follower) => Promise<void>;
    /** Takes in a run that was made elsewhere, and shows it. */
    add: (run: Omit<Run, "id">) => void;
    /** Says why one that was made elsewhere has no recording. Null for a new try. */
    fail: (failure: Omit<FailedStart, "mayHaveWritten"> | null) => void;
    /** @param before An earlier run to compare it with. */
    show: (id: number, before?: number) => void;
}

/** Whether a run belongs to a class as it stands in the list. What nothing calls yet can be described in many ways, and all of them are its runs. */
export const isOfTarget = ({ target: { className, api, step } }: Run, target: Target): boolean =>
    className === target.className && api?.name === target.api?.name && (!step?.id || !target.step?.id || step.id === target.step.id);

/** The runs before one that can be compared with it, the newest first. */
export const earlierRuns = (runs: Run[], { id, target }: Run): Run[] => {
    const callerOf = ({ step, className, api }: Target) => [className, api?.name, step?.id ?? step?.name].join(" ");
    return runs.filter((run) => run.id < id && callerOf(run.target) === callerOf(target));
};

/** Whether the step was registered in the same way, with the same images and configuration. */
export const isSameStep = (run: Run, other: Run): boolean => JSON.stringify(run.target.step) === JSON.stringify(other.target.step);

/** What the helper gets of the inputs. */
export const sent = ({ target, inputs, record, call }: Omit<Order, "keep">): Input[] => (call ? [] : prepare(target, inputs, record?.id ?? null).inputs);

const inputOf = (order: Omit<Order, "keep">) => order.call?.id ?? sent(order);

export const isSameInput = (run: Run, other: Run): boolean => JSON.stringify(inputOf(run)) === JSON.stringify(inputOf(other));

/** The same for everything that runs the same with the same inputs. */
export const orderKey = (order: Omit<Order, "keep">): string => JSON.stringify([idOf(order.target), triggerOf(order.target.step), inputOf(order)]);

interface Workspace {
    /** The build as it is now. */
    refresh: () => Promise<KnownBuild>;
    checkHelper: () => Promise<void>;
    checkSources: () => Promise<void>;
}

/** After these the run may have come to its end all the same. */
const UNKNOWN_END = new Set<Failure["reason"]>(["error", "incomplete", "timeLimit"]);

/** A recording takes some MB at most. */
const MOST_RUNS = 20;

export function createRunStore({ files, actions }: { files: ProjectFiles; actions: DataverseActions }, workspace: Workspace): StoreApi<RunState> {
    let last = 0;
    /** Every test case needs its last run and the one before, to compare them. */
    let most = MOST_RUNS;
    /** The real calls run one after the other. */
    let followed: Promise<unknown> = Promise.resolve();
    return createStore<RunState>((set, get, store) => {
        /** Once nothing is on its way. */
        const isIdle = () =>
            new Promise<void>((resolve) => {
                if (!get().current) return resolve();
                const stop = store.subscribe(({ current }) => {
                    if (current) return;
                    stop();
                    resolve();
                });
            });
        const withRun = (run: Run): Run[] => {
            const { runs, shown } = get();
            // Real calls come in by themselves, and must not push out what the user has tried.
            const isLikeIt = ({ call }: Run) => Boolean(call) === Boolean(run.call);
            const outdated = new Set(runs.filter(isLikeIt).slice(most - 1));
            return [run, ...runs.filter((each) => !outdated.has(each) || each.id === shown[0])];
        };
        const run = async (order: Order, isNew = false): Promise<Loadable<Run>> => {
            set({ current: order });
            const at = Date.now();
            let builtAt: number | null = null;
            const work = async (): Promise<Run> => {
                const build = await workspace.refresh();
                builtAt = build.builtAt;
                const recording = await runTarget(files, actions, { ...order, build, inputs: sent(order) });
                return { ...order, id: ++last, isNew, at, build, recording, stops: null, sources: await readSources(files, recording, build.builtAt) };
            };
            const done = await loaded(RUN_LIMIT_MS, work());
            const attempt: Attempt =
                done.status === "ready"
                    ? {
                          at,
                          step: order.target.step,
                          builtAt,
                          run: done.value.id,
                          outcome: outcomeOf(done.value.recording),
                          failure: null,
                          newer: newerFiles(done.value.sources),
                      }
                    : {
                          at,
                          step: order.target.step,
                          builtAt,
                          run: null,
                          outcome: null,
                          failure: done as Extract<typeof done, { status: "failed" }>,
                          newer: [],
                      };
            set({
                attempts: { ...get().attempts, [orderKey(order)]: attempt },
                ...(done.status === "ready" && { runs: withRun(done.value) }),
            });
            return done;
        };
        return {
            runs: [],
            shown: [],
            compared: null,
            current: null,
            isAwaited: false,
            failure: null,
            attempts: {},
            async start(order) {
                if (get().current) return;
                set({ failure: null, isAwaited: true });
                const done = await run(order);
                if (done.status === "ready") set({ shown: [done.value.id, ...get().shown], failure: null });
                if (done.status === "failed") set({ failure: { ...done, order, mayHaveWritten: order.keep && UNKNOWN_END.has(done.reason) } });
                set({ current: null, isAwaited: false });
                void workspace.checkSources();
                // Somebody else may have removed or updated the helper.
                if (done.status === "failed") await workspace.checkHelper();
            },
            async startAll(orders) {
                if (get().current) return;
                most = Math.max(MOST_RUNS, 2 * orders.length);
                let hasFailed = false;
                for (const order of orders) hasFailed = (await run({ ...order, keep: false })).status === "failed" || hasFailed;
                set({ current: null });
                void workspace.checkSources();
                if (hasFailed) await workspace.checkHelper();
            },
            async follow(order, { isWanted, isAwaited }) {
                const work = async () => {
                    await isIdle();
                    if (!isWanted()) return;
                    const done = await run({ ...order, keep: false }, true);
                    set({ current: null });
                    if (done.status === "failed") await workspace.checkHelper();
                    else if (done.status === "ready" && isAwaited()) get().show(done.value.id);
                    void workspace.checkSources();
                };
                const done = followed.then(work);
                // One that goes wrong does not end the others.
                followed = done.catch(() => {});
                await done;
            },
            add(run) {
                const added = { ...run, id: ++last };
                set({ runs: withRun(added), shown: [added.id, ...get().shown], failure: null });
            },
            fail: (failure) => set({ failure: failure && { ...failure, mayHaveWritten: false } }),
            show: (id, before) =>
                set({
                    shown: [id, ...get().shown.filter((each) => each !== id)],
                    compared: before === undefined ? null : { run: id, before },
                    runs: get().runs.map((run) => (run.id === id && run.isNew ? { ...run, isNew: false } : run)),
                }),
        };
    });
}
