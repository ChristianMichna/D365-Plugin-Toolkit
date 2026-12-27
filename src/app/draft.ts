/** What the user has entered for a class, kept while the window is open. */
import type { RealCall } from "../core/capture";
import type { Field } from "../core/customApis";
import type { FoundRecord } from "../core/records";
import { fitInputs, type TypedInput } from "../core/inputs";
import { idOf, type Target } from "../core/run";
import type { Order } from "./runStore";
import { describeStep, triggerOf, type Trigger } from "../core/steps";

export interface Draft {
    /** For a step on a change of a record: the columns that change. */
    inputs: TypedInput[];
    /** The one that changes. */
    record: FoundRecord | null;
    /** For a class that nothing calls: what it is meant for. Null when the user names its inputs. */
    trigger: Trigger | null;
    /** Whether a real call sets a step off instead. */
    isReal: boolean;
    /** Null while the user has chosen none. */
    call: RealCall | null;
    keep: boolean;
}

export const NEW_DRAFT: Draft = {
    inputs: [],
    record: null,
    trigger: { message: "Update", table: null, stage: "PreOperation" },
    isReal: false,
    call: null,
    keep: false,
};

/** What a draft belongs to. A step that has moved to another table starts anew. */
export const draftKey = (target: Target): string => [idOf(target), target.step?.message, target.step?.table].join(" ");

/** What was entered for a run. One that keeps its data is only started after the user has said so again. */
export const enteredFor = ({ target, inputs, record, call = null }: Omit<Order, "keep">): Draft => ({
    inputs,
    record,
    call,
    trigger: triggerOf(target.step),
    isReal: call !== null,
    keep: false,
});

export const newInput = (): TypedInput => ({ name: "", type: "String", value: null });

/** A column that changes, without its new value. */
export const asInput = (column: Field): TypedInput => ({
    name: column.name,
    type: column.type,
    value: null,
    column,
    ...(column.table && { table: column.table }),
});

/** What the user has entered for a class before. What was entered before it got its Custom API or its step stays, as far as it fits. */
export function draftFor(target: Target, drafts: Record<string, Draft>): Draft {
    const { api, step } = target;
    const own = drafts[draftKey(target)];
    const ofClass = drafts[draftKey({ ...target, api: null, step: null })];
    if (api) {
        const before = own ?? ofClass ?? NEW_DRAFT;
        return { ...before, inputs: fitInputs(api.fields, before.inputs) };
    }
    const isSame = step && ofClass?.trigger?.message === step.message && ofClass.trigger.table === step.table;
    return own ?? (isSame ? ofClass : NEW_DRAFT);
}

/** What runs: a class that nothing calls gets the step the user has described. */
export const asDescribed = (target: Target, { trigger }: Draft): Target =>
    target.api || target.step || !trigger ? target : { ...target, step: describeStep(target.className, trigger) };

/** The way back: what stands in the list, and what the user has described for it. */
export function undescribed(target: Target): { target: Target; trigger: Trigger | null } {
    const trigger = triggerOf(target.step);
    return { target: trigger ? { ...target, step: null } : target, trigger };
}
