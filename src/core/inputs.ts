/** What the user has typed becomes what the plug-in gets. */
import type { Input } from "./helper";

export type InputProblem = "required" | "number" | "whole" | "id" | "date" | "table" | "name";

const ID = /^\{?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}?$/i;
const WHOLE = /^-?\d+$/;
/** With a comma or a point, but without a separator for thousands. */
const NUMBER = /^-?\d+(?:[.,]\d+)?$/;

/** Why a text is no value of its type, or null. */
function problemOf({ type, value, table }: Input): InputProblem | null {
    const text = value?.trim() ?? "";
    switch (type) {
        case "Decimal":
        case "Float":
        case "Money":
            return NUMBER.test(text) ? null : "number";
        case "Integer":
        case "Picklist":
            return WHOLE.test(text) ? null : "whole";
        case "DateTime":
            return Number.isNaN(Date.parse(text)) ? "date" : null;
        case "Guid":
            return ID.test(text) ? null : "id";
        case "EntityReference":
            return !table?.trim() ? "table" : ID.test(text) ? null : "id";
        case "Entity":
            return !table?.trim() ? "table" : text && !ID.test(text) ? "id" : null;
        default:
            return null;
    }
}

/** The value the way the helper reads it, whatever the language of the user is. */
function written({ type, value }: Input): string | null {
    const text = value?.trim() ?? "";
    switch (type) {
        case "Decimal":
        case "Float":
        case "Money":
            return text.replace(",", ".");
        case "DateTime":
            return new Date(text).toISOString();
        case "Guid":
        case "EntityReference":
        case "Entity":
            return ID.exec(text)?.[1] ?? null;
        case "Integer":
        case "Picklist":
            return text;
        default:
            return value;
    }
}

/** A field nobody has filled in is not sent, like a call that leaves the parameter out. */
const isEmpty = ({ type, value, table, items }: Input): boolean =>
    type === "Entity" ? !table?.trim() && !value?.trim() && !items?.length : type === "StringArray" ? !items?.length : !value?.trim();

export interface Prepared {
    inputs: Input[];
    /** By the place of the input, for a column of a record "2.0". */
    problems: Record<string, InputProblem>;
}

/** @param required The names of the inputs that must have a value. */
export function prepareInputs(inputs: Input[], required: string[] = [], place = ""): Prepared {
    const problems: Prepared["problems"] = {};
    const prepared: Input[] = [];
    inputs.forEach((input, index) => {
        const at = `${place}${index}`;
        if (isEmpty(input)) {
            if (required.includes(input.name)) problems[at] = "required";
            return;
        }
        const problem = input.name.trim() ? problemOf(input) : "name";
        if (problem) {
            problems[at] = problem;
            return;
        }
        const columns = input.type === "Entity" ? prepareInputs(input.items ?? [], [], `${at}.`) : null;
        Object.assign(problems, columns?.problems);
        const { name, type, table, items } = input;
        prepared.push({ name: name.trim(), type, value: written(input), table: table?.trim(), items: columns?.inputs ?? items });
    });
    return { inputs: prepared, problems };
}
