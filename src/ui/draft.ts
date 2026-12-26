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

export const draftFor = ({ api }: Target): Draft => ({
    inputs: (api?.fields ?? []).map(({ name, type, table }) => ({ name, type, value: null, table: table ?? "" })),
    keep: false,
});
