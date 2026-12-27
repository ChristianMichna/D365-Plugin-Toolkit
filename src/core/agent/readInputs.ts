/**
 * The inputs of a run as an AI writes them: plain JSON, with the types of the Custom API where there is one. What it names reaches the
 * plug-in as it is, also null and an empty text. What cannot is an error.
 */
import type { Field } from "../customApis";
import { INPUT_TYPES, type Input, type InputType } from "../helper";
import { problemOf, written, type InputProblem } from "../inputs";

const PROBLEMS: Partial<Record<InputProblem, string>> = {
    whole: "a whole number of 32 bits",
    id: "the complete id of a record",
};

/** Where a program writes no more than one form of a value, but a person may write several. */
const EXACT: Partial<Record<InputType, [RegExp, string]>> = {
    Boolean: [/^(?:true|false)$/, "true or false"],
    DateTime: [/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/, "a date with its time zone, like 2027-01-31T10:00:00Z"],
    Decimal: [/^-?\d+(?:\.\d+)?$/, "a number like 1234.5, as a text when it is very large or small"],
    Float: [/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i, "a number like 1234.5"],
    Money: [/^-?\d+(?:\.\d+)?$/, "a number like 1234.5, as a text when it is very large or small"],
};

/** Besides the name, the type and the value. */
const KEYS: Partial<Record<InputType, string[]>> = { Entity: ["table", "columns"], EntityReference: ["table"] };

export type Json = Record<string, unknown>;

/** A wrong name would otherwise go unnoticed, and the run would test something else. */
export function checkKeys(given: Json, known: string[], owner: string) {
    const [wrong] = Object.keys(given).filter((key) => !known.includes(key));
    if (wrong !== undefined) throw new Error(`${owner} has no "${wrong}", only ${known.join(", ")}.`);
}

export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function textOf(value: unknown, name: string): string | null {
    if (value === null) return null;
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    throw new Error(`${name}: value must be a text, a number, true, false or null.`);
}

function typeOf(given: Json, name: string, field: Field | undefined): InputType {
    const type = given.type === undefined ? field?.type : INPUT_TYPES.find((each) => each === given.type);
    if (!type) throw new Error(`${name} needs a type, one of ${INPUT_TYPES.join(", ")}.`);
    if (field && type !== field.type) throw new Error(`${name} is of type ${field.type}.`);
    if (type === "EntityCollection") throw new Error(`${name}: a list of records cannot be entered yet. Leave it out.`);
    return type;
}

/** One value the way the helper reads it. */
function valueOf(input: Input): string | null {
    const { name, type, value } = input;
    if (value === null) return null;
    const [pattern, wanted] = EXACT[type] ?? [];
    if (pattern && !pattern.test(value)) throw new Error(`${name} must be ${wanted}.`);
    // JavaScript makes March 3 of February 31.
    const day = value.slice(0, 10);
    const isDay = () => !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
    if (type === "DateTime" && !isDay()) throw new Error(`${name}: there is no ${day}.`);
    const problem = problemOf(input);
    // The window asks a person about numbers like 1.234. Here they are fine once they fit the pattern.
    if (problem && problem !== "ambiguous" && problem !== "number") throw new Error(`${name} must be ${PROBLEMS[problem] ?? wanted}.`);
    return written(input);
}

type Explain = (name: string) => string;

function readInput(given: unknown, fields: Field[] | null, unknown?: Explain): Input {
    if (!isObject(given) || typeof given.name !== "string" || !given.name) throw new Error("Every input must be an object with a name.");
    const { name, value, columns } = given;
    const field = fields?.find((each) => each.name === name);
    if (fields && !field)
        throw new Error(unknown?.(name) ?? `There is no input "${name}". The Custom API has: ${fields.map((each) => each.name).join(", ") || "none"}.`);
    const type = typeOf(given, name, field);
    checkKeys(given, ["name", "type", "value", ...(KEYS[type] ?? [])], `${name}, of type ${type},`);
    if (value === undefined && type !== "Entity") throw new Error(`${name} needs a value. It can be null.`);
    if (type === "StringArray") {
        if (!Array.isArray(value)) throw new Error(`${name}: value must be a list of texts.`);
        return { name, type, value: null, items: value.map((text) => ({ name: "", type: "String", value: textOf(text, name) })) };
    }
    if (given.table !== undefined && typeof given.table !== "string") throw new Error(`${name}: table must be the logical name of a table.`);
    if (columns !== undefined && !Array.isArray(columns)) throw new Error(`${name}: columns must be a list.`);
    const table = given.table?.trim() ?? field?.table;
    if (field?.table && table !== field.table) throw new Error(`${name} is a record of ${field.table}.`);
    const input: Input = { name, type, table: table ?? undefined, value: textOf(value ?? null, name) };
    if (!table && (type === "Entity" || (type === "EntityReference" && input.value !== null)))
        throw new Error(`${name} needs table, the logical name of a table.`);
    return { ...input, value: valueOf(input), ...(columns && { items: readList(columns, null) }) };
}

function readList(given: unknown[], fields: Field[] | null, unknown?: Explain): Input[] {
    const inputs = given.map((each) => readInput(each, fields, unknown));
    const twice = inputs.find(({ name }, index) => inputs.findIndex((each) => each.name === name) !== index);
    if (twice) throw new Error(`${twice.name} is there twice.`);
    return inputs;
}

/**
 * @param fields Of the Custom API or the table, null for a class without one.
 * @param unknown What to say of a name that is not among them.
 */
export function readInputs(given: unknown, fields: Field[] | null, unknown?: Explain): Input[] {
    if (given !== undefined && !Array.isArray(given)) throw new Error("inputs must be a list.");
    const inputs = readList(given ?? [], fields, unknown);
    // A list of records cannot be entered, so nobody is asked for one.
    const missing = (fields ?? []).filter(
        ({ name, type, isOptional }) => !isOptional && type !== "EntityCollection" && !inputs.some((input) => input.name === name),
    );
    if (missing.length) throw new Error(`These inputs are required: ${missing.map(({ name }) => name).join(", ")}.`);
    return inputs;
}
