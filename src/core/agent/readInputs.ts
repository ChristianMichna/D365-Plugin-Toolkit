/** The inputs of a run as an AI writes them: plain JSON, with the types of the Custom API where there is one. */
import type { Field } from "../customApis";
import { INPUT_TYPES, type Input, type InputType } from "../helper";
import { prepareInputs, type InputProblem } from "../inputs";

const PROBLEMS: Record<InputProblem, string> = {
    required: "needs a value",
    number: "must be a number like 1234.5",
    ambiguous: "must be a number like 1234.5",
    whole: "must be a whole number of 32 bits",
    id: "must be the complete id of a record",
    date: "must be a date like 2027-01-31T10:00:00Z",
    table: "needs table, the logical name of a table",
    name: "needs a name",
};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function textOf(value: unknown, name: string): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    throw new Error(`${name}: value must be a text, a number, true or false.`);
}

function typeOf(given: Json, name: string, field: Field | undefined): InputType {
    const type = given.type === undefined ? field?.type : INPUT_TYPES.find((each) => each === given.type);
    if (!type) throw new Error(`${name} needs a type, one of ${INPUT_TYPES.join(", ")}.`);
    if (field && type !== field.type) throw new Error(`${name} is of type ${field.type}.`);
    if (type === "EntityCollection") throw new Error(`${name}: a list of records cannot be entered yet. Leave it out.`);
    return type;
}

function readInput(given: unknown, fields: Field[] | null): Input {
    if (!isObject(given) || typeof given.name !== "string") throw new Error("Every input must be an object with a name.");
    const { name, value, table, columns } = given;
    const field = fields?.find((each) => each.name === name);
    if (fields && !field) throw new Error(`There is no input "${name}". The Custom API has: ${fields.map((each) => each.name).join(", ") || "none"}.`);
    const type = typeOf(given, name, field);
    const input = { name, type, table: typeof table === "string" ? table : (field?.table ?? "") };
    if (type === "StringArray") {
        if (!Array.isArray(value)) throw new Error(`${name}: value must be a list of texts.`);
        return { ...input, value: null, items: value.map((text) => ({ name: "", type: "String", value: textOf(text, name) })) };
    }
    if (columns === undefined) return { ...input, value: textOf(value, name) };
    if (type !== "Entity" || !Array.isArray(columns)) throw new Error(`${name}: columns must be a list, and only an Entity has them.`);
    return { ...input, value: textOf(value, name), items: columns.map((column) => readInput(column, null)) };
}

/** @param fields Of the Custom API, null for a class without one. */
export function readInputs(given: unknown, fields: Field[] | null): Input[] {
    if (given !== undefined && !Array.isArray(given)) throw new Error("inputs must be a list.");
    const wanted = ((given ?? []) as unknown[]).map((each) => readInput(each, fields));
    // What is not named is an input without a value, so that a required one is noticed.
    const missing = (fields ?? []).filter(({ name }) => !wanted.some((input) => input.name === name));
    const inputs = [...wanted, ...missing.map(({ name, type, table }): Input => ({ name, type, table: table ?? "", value: null }))];
    const prepared = prepareInputs(inputs, { fields: fields ?? [], isExact: true });
    const problems = Object.entries(prepared.problems).map(([place, problem]) => {
        const [first, column] = place.split(".").map(Number);
        const input = inputs[first ?? 0];
        const name = column === undefined ? input?.name : `${input?.name ?? ""}, column ${input?.items?.[column]?.name ?? ""}`;
        return `${name ?? ""} ${PROBLEMS[problem]}.`;
    });
    if (problems.length) throw new Error(problems.join(" "));
    return prepared.inputs;
}
