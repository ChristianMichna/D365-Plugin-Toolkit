/** A change of a record that sets a step off, as the user enters it. */
import type { Field } from "./customApis";
import { ProblemError } from "./errors";
import { problemOf, written, type Prepared, type TypedInput } from "./inputs";
import type { DataverseClient } from "./ports";
import { loadTable } from "./records";
import { changesRecord, targetOf, type PluginStep } from "./steps";
import { SHOWN_VALUE } from "./webApi";

/** One whose change the tool can put together, because it knows the table. */
export type ChangeStep = PluginStep & { table: string };

/** The window does not know which one to take. */
export const isForEveryTable = ({ message, table }: PluginStep): boolean => changesRecord(message) && !table;

export const isChangeStep = (step: PluginStep | null): step is ChangeStep => step?.table != null && changesRecord(step.message);

/** Whether what the step makes of its Target is saved. After saving that has no effect any more, and other messages have no columns. */
export const changesTarget = ({ stage, message }: PluginStep): boolean => stage !== "PostOperation" && ["Create", "Update"].includes(message);

/** Whether Dataverse would call the step for a change of these columns. */
export const listensTo = ({ message, filter }: PluginStep, columns: string[]): boolean =>
    message !== "Update" || !filter.length || columns.some((name) => filter.includes(name));

/** A column without a value is emptied, which is a change like every other. Problems also stand under "record" and "columns". */
export function prepareChange({ message, table }: ChangeStep, record: string | null, columns: TypedInput[]): Prepared {
    const problems: Prepared["problems"] = {};
    // Deleting changes no columns, and what is new has no id. Something may still be there from another message.
    const named = (message === "Delete" ? [] : columns).flatMap((column, index) => {
        if (!column.name) return [];
        const { name, type } = column;
        const of = column.table?.trim();
        // Where the metadata leave the table open the user has chosen one, and still has to choose the record.
        const isBegun = column.column?.table === null && of;
        if (!column.value?.trim() && !isBegun) return [{ name, type, table: of, value: null }];
        const problem = problemOf(column);
        if (problem) problems[index] = problem;
        return [{ name, type, table: of, value: problem ? null : written(column) }];
    });
    if (message !== "Create" && !record) problems.record = "id";
    if (message !== "Delete" && !named.length) problems.columns = "columns";
    return { inputs: targetOf(message, table, message === "Create" ? null : record, named), problems };
}

/** What a record holds. */
export interface RecordValues {
    /** The value of a column, null for an empty one. */
    of: (column: Field) => string | null;
    /** The value of a column the way the user would enter it, to change only a part of it. */
    input: (column: Field) => TypedInput;
    /** The columns with a value, each as Dataverse shows it. */
    filled: Array<{ name: string; text: string }>;
}

const TABLE_OF_LOOKUP = "Microsoft.Dynamics.CRM.lookuplogicalname";

const twoDigits = (number: number) => String(number).padStart(2, "0");

/** A moment the way a field for dates takes it. */
function entered(iso: string, behavior: Field["behavior"]): string {
    if (behavior) return iso.replace(/Z$/, "");
    const at = new Date(iso);
    const day = [at.getFullYear(), twoDigits(at.getMonth() + 1), twoDigits(at.getDate())].join("-");
    return `${day}T${[at.getHours(), at.getMinutes(), at.getSeconds()].map(twoDigits).join(":")}`;
}

export async function loadValues(client: DataverseClient, table: string, id: string): Promise<RecordValues> {
    const { EntitySetName: set, PrimaryIdAttribute: key } = await loadTable(client, table);
    const row = (await client.getJson(`${set}(${id})`)) as Record<string, string | number | boolean | null | undefined>;
    // PPTB turns what it cannot read into an empty object.
    if (!row[key]) throw new ProblemError("incomplete", `The answer of Dataverse is incomplete: ${set}(${id})`);
    return {
        of({ name, type }) {
            const key = type === "EntityReference" ? `_${name}_value` : name;
            const value = row[key] ?? null;
            if (value === null) return null;
            const shown = row[`${key}@${SHOWN_VALUE}`];
            if (type === "EntityReference") return String(shown ?? value);
            return type === "Picklist" && shown ? `${value} (${shown})` : String(value);
        },
        input(column) {
            const { name, type, table, tables, behavior } = column;
            const key = type === "EntityReference" ? `_${name}_value` : name;
            const value = row[key] ?? null;
            const input: TypedInput = { name, type, value: value === null ? null : String(value), column, ...(table && { table }) };
            if (input.value === null) return input;
            if (type === "DateTime") return { ...input, value: entered(input.value, behavior) };
            // Three digits behind the point could also be meant as a thousand.
            if (problemOf(input) === "ambiguous") return { ...input, value: `${input.value}0` };
            if (type !== "EntityReference") return input;
            const of = row[`${key}@${TABLE_OF_LOOKUP}`] ?? tables?.[0];
            return { ...input, ...(of != null && { table: String(of) }), recordName: String(row[`${key}@${SHOWN_VALUE}`] ?? value) };
        },
        filled: Object.entries(row)
            .flatMap(([key, value]) => {
                if (key.includes("@") || value === null || value === "") return [];
                return [{ name: /^_(\w+)_value$/.exec(key)?.[1] ?? key, text: String(row[`${key}@${SHOWN_VALUE}`] ?? value) }];
            })
            .sort((a, b) => a.name.localeCompare(b.name)),
    };
}
