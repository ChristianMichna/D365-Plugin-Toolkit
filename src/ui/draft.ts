/** What the user has entered for a class, kept while the window is open. */
import type { FoundRecord } from "../core/records";
import type { TypedInput } from "../core/inputs";
import { idOf, type Target } from "../core/run";

export interface Draft {
    /** For a step on a change of a record: the columns that change. */
    inputs: TypedInput[];
    /** The one that changes. */
    record: FoundRecord | null;
    keep: boolean;
}

/** What a draft belongs to. A step that has moved to another table starts anew. */
export const keyOf = (target: Target): string => [idOf(target), target.step?.message, target.step?.table].join(" ");

export const newInput = (): TypedInput => ({ name: "", type: "String", value: null });

/** The fields of the class as they are now, with what the user has entered under the same names before. */
export function draftFor({ api }: Target, before: Draft = { inputs: [], record: null, keep: false }): Draft {
    if (!api) return before;
    const inputs = api.fields.map(({ name, type, table }): TypedInput => {
        const known = before.inputs.find((input) => input.name === name && input.type === type && (!table || input.table === table));
        return known ?? { name, type, value: null, table: table ?? "" };
    });
    return { ...before, inputs };
}
