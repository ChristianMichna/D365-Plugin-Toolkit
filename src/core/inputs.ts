/** What the user has typed becomes what the plug-in gets. */
import type { Field } from "./customApis";
import type { Input } from "./helper";
import { idIn } from "./webApi";

/** An input as the user has entered it, with the name of the record behind the id. */
export interface TypedInput extends Input {
    recordName?: string;
    items?: TypedInput[];
    /** What the metadata say, for a column of a known table. */
    column?: Field;
}

export type InputProblem = "required" | "number" | "ambiguous" | "whole" | "id" | "date" | "table" | "name" | "columns" | "trigger";

const WHOLE = /^-?\d+$/;
const LARGEST = 2 ** 31;
/** With a comma or a point, but without a separator for thousands. */
const NUMBER = /^-?\d+(?:[.,]\d+)?$/;
/** A thousand in one country, a fraction in the other. */
const AMBIGUOUS = /^-?[1-9]\d{0,2}[.,]\d{3}$/;

/** Why a text is no value of its type, or null. */
export function problemOf({ type, value, table }: Input): InputProblem | null {
    const text = value?.trim() ?? "";
    switch (type) {
        case "Decimal":
        case "Float":
        case "Money":
            return AMBIGUOUS.test(text) ? "ambiguous" : NUMBER.test(text) ? null : "number";
        case "Integer":
        case "Picklist":
            return WHOLE.test(text) && Number(text) >= -LARGEST && Number(text) < LARGEST ? null : "whole";
        case "DateTime":
            return Number.isNaN(Date.parse(text)) ? "date" : null;
        case "Guid":
            return idIn(text) ? null : "id";
        case "EntityReference":
            return !table?.trim() ? "table" : idIn(text) ? null : "id";
        case "Entity":
            return !table?.trim() ? "table" : text && !idIn(text) ? "id" : null;
        default:
            return null;
    }
}

/** The value the way the helper reads it, whatever the language of the user is. */
export function written({ type, value, column }: TypedInput): string | null {
    const text = value?.trim() ?? "";
    switch (type) {
        case "Decimal":
        case "Float":
        case "Money":
            return text.replace(",", ".");
        case "DateTime":
            // Dataverse keeps both kinds without a time zone. A day alone is one in UTC for JavaScript.
            return new Date(column?.behavior === "TimeZoneIndependent" ? `${text}Z` : text).toISOString();
        case "Guid":
        case "EntityReference":
        case "Entity":
            return idIn(text);
        case "Integer":
        case "Picklist":
            return text;
        default:
            return value;
    }
}

/** The inputs of a Custom API as it is now, with what the user has entered under the same names before. */
export const fitInputs = (fields: Field[], before: TypedInput[]): TypedInput[] =>
    fields.map(({ name, type, table }) => {
        const known = before.find((input) => input.name === name && input.type === type && (!table || input.table === table));
        return known ?? { name, type, value: null, table: table ?? "" };
    });

/** A field nobody has filled in is not sent, like a call that leaves the parameter out. */
const isEmpty = ({ value, table, items }: Input, field: Definition | undefined): boolean =>
    !value?.trim() && !items?.length && (!table?.trim() || table === field?.table);

type Definition = Pick<Field, "name" | "type" | "table" | "isOptional">;

export interface Prepared {
    inputs: Input[];
    /** By the place of the input, for a column of a record "2.0". */
    problems: Record<string, InputProblem>;
}

/** @param fields What the Custom API says about its inputs. */
export function prepareInputs(inputs: Input[], fields: Definition[] = [], place = ""): Prepared {
    const problems: Prepared["problems"] = {};
    const prepared: Input[] = [];
    inputs.forEach((input, index) => {
        const at = `${place}${index}`;
        const field = fields.find(({ name }) => name === input.name);
        if (isEmpty(input, field)) {
            // The window has no way to enter a list of records yet.
            if (field && !field.isOptional && field.type !== "EntityCollection") problems[at] = "required";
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
        // Who ends the last text with Enter has not begun another one.
        const texts = items?.at(-1)?.value === "" ? items.slice(0, -1) : items;
        prepared.push({ name: name.trim(), type, value: written(input), table: table?.trim(), items: columns?.inputs ?? texts });
    });
    return { inputs: prepared, problems };
}
