/** What the user has entered for a class, kept while the window is open. */
import type { Input } from "../core/helper";
import type { Target } from "../core/run";

/** An input with the name of the record behind the id. */
export interface DraftInput extends Input {
    recordName?: string;
    items?: DraftInput[];
}

export interface Draft {
    inputs: DraftInput[];
    keep: boolean;
}

export const newInput = (): DraftInput => ({ name: "", type: "String", value: null });

/** The fields of the class as they are now, with what the user has entered under the same names before. */
export function draftFor({ api }: Target, before: Draft = { inputs: [], keep: false }): Draft {
    if (!api) return before;
    const inputs = api.fields.map(({ name, type, table }): DraftInput => {
        const known = before.inputs.find((input) => input.name === name && input.type === type && (!table || input.table === table));
        return known ?? { name, type, value: null, table: table ?? "" };
    });
    return { ...before, inputs };
}
