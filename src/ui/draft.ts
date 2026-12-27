/** What the user has entered for a class, kept while the window is open. */
import type { RealCall } from "../core/capture";
import type { FoundRecord } from "../core/records";
import { fitInputs, type TypedInput } from "../core/inputs";
import { idOf, type Target } from "../core/run";

export interface Draft {
    /** For a step on a change of a record: the columns that change. */
    inputs: TypedInput[];
    /** The one that changes. */
    record: FoundRecord | null;
    /** For a step: whether a real call sets it off instead. */
    isReal: boolean;
    /** Null for the newest. */
    call: RealCall | null;
    keep: boolean;
}

export const NEW_DRAFT: Draft = { inputs: [], record: null, isReal: false, call: null, keep: false };

/** What a draft belongs to. A step that has moved to another table starts anew. */
export const keyOf = (target: Target): string => [idOf(target), target.step?.message, target.step?.table].join(" ");

export const newInput = (): TypedInput => ({ name: "", type: "String", value: null });

/** The fields of the class as they are now, with what the user has entered under the same names before. */
export const draftFor = ({ api }: Target, before = NEW_DRAFT): Draft => (api ? { ...before, inputs: fitInputs(api.fields, before.inputs) } : before);
