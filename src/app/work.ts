/** What follows from the class in view, what is entered for it, and the runs there are. */
import type { InputProblem } from "../core/inputs";
import type { RealCall } from "../core/capture";
import { hasSameValues } from "../core/recordedCall";
import { idOf, prepare, type Target } from "../core/run";
import type { DeskState } from "./deskStore";
import { asDescribed, draftFor, draftKey, type Draft } from "./draft";
import { earlierRuns, isOfTarget, isSameInput, orderKey, type Order, type Run, type RunState } from "./runStore";

export interface Work {
    /** As it stands in the list. */
    target: Target;
    /** With what the user has described for it. */
    tried: Target;
    /** The user has not chosen a class of this project yet, and the first one is in view. */
    isUnchosen: boolean;
    draft: Draft;
    /** The real call that is chosen. */
    call: RealCall | null;
    order: Omit<Order, "keep">;
    /** Of the order, see `orderKey`. */
    key: string;
    problems: Record<string, InputProblem>;
    isWrong: boolean;
    isChecked: boolean;
    isConfirmed: boolean;
    /** Of the class, the newest first. */
    runs: Run[];
    shown: Run | null;
    /** Whether the one in view has other inputs than those that are entered. */
    isStale: boolean;
    /** Another plug-in had changed the values of the real call in view just before it was the turn of the step. With the run that has got them. */
    changed: { run: Run | null } | null;
    /** Those before the one in view that can be compared with it. */
    earlier: Run[];
    compared: Run | null;
}

const isListed = (targets: Target[], { selected }: DeskState): boolean =>
    selected !== null && targets.some((each) => idOf(each) === idOf(selected) || each.className === selected.className);

/** The class in view. One that nothing called may have got a Custom API or a step since it was chosen. */
const inView = (targets: Target[], selected: Target | null): Target | undefined =>
    targets.find((each) => selected && idOf(each) === idOf(selected)) ?? targets.find(({ className }) => className === selected?.className) ?? targets[0];

/**
 * @param runs Those of the project.
 * @param calls Those of the step in view that Dataverse has recorded, as far as the window knows them.
 */
export function workOf(targets: Target[], desk: DeskState, runs: Run[], { shown: seen, compared }: RunState, calls: RealCall[]): Work | null {
    const target = inView(targets, desk.selected);
    if (!target) return null;
    const entered = draftFor(target, desk.drafts);
    const tried = asDescribed(target, entered);
    // Only a step has real calls, and only something else can keep its data. It may have become the one or the other since.
    const draft = tried.step ? { ...entered, keep: false } : { ...entered, isReal: false };
    const own = runs.filter((run) => isOfTarget(run, target));
    const last = seen.find((id) => own.some((run) => run.id === id));
    const seenRun = own.find((run) => run.id === last);
    // The first call opens itself, so it is chosen until the user chooses another one.
    const chosen = draft.isReal ? (draft.call ?? seenRun?.call ?? null) : null;
    /** With the values of the log, once it has the call. */
    const asLogged = (call: RealCall): RealCall => {
        const known = [call, ...calls, ...own.flatMap((run) => run.call ?? [])];
        return known.find(({ id, isLogged }) => isLogged && id === call.id) ?? call;
    };
    const call = chosen && asLogged(chosen);
    const order = { target: tried, inputs: draft.inputs, record: draft.record, call };
    const key = orderKey(order);
    // One the user has not looked at yet only comes up with its own inputs.
    const shown = seenRun ?? own.find((run) => orderKey(run) === key) ?? null;
    const { problems } = prepare(tried, draft.inputs, draft.record?.id ?? null);
    const earlier = shown ? earlierRuns(own, shown) : [];
    const { recorded } = shown?.call ? asLogged(shown.call) : {};
    const hasOldValues = shown?.call && recorded !== undefined && !hasSameValues(shown.call.recorded, recorded);
    return {
        target,
        tried,
        isUnchosen: !isListed(targets, desk),
        draft,
        call,
        order,
        key,
        // A real call has inputs of its own.
        problems: draft.isReal ? {} : problems,
        isWrong: !draft.isReal && Object.keys(problems).length > 0,
        isChecked: desk.checked === draftKey(target),
        isConfirmed: desk.confirmed === draftKey(target),
        runs: own,
        shown,
        isStale: shown !== null && orderKey(shown) !== key,
        changed: hasOldValues ? { run: own.find(({ call }) => call && call.id === shown.call?.id && hasSameValues(call.recorded, recorded)) ?? null } : null,
        earlier,
        compared: (compared?.run === shown?.id && earlier.find((run) => run.id === compared?.before)) || null,
    };
}

/** The last run with the same inputs and another build. What a correction has done shows between the two. */
export const beforeCorrection = ({ shown, earlier }: Work): Run | null =>
    (shown && earlier.find((run) => isSameInput(run, shown) && run.build.builtAt !== shown.build.builtAt)) ?? null;
