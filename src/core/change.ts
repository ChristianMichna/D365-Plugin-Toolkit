/** A change of a record that sets a step off, as the user enters it. */
import type { Field } from "./customApis";
import { problemOf, written, type Prepared, type TypedInput } from "./inputs";
import type { DataverseClient } from "./ports";
import { loadTable } from "./records";
import { changesRecord, targetOf, type PluginStep } from "./steps";

/** One whose change the tool can put together, because it knows the table. */
export type ChangeStep = PluginStep & { table: string };

export const isChangeStep = (step: PluginStep | null): step is ChangeStep => step?.table != null && changesRecord(step.message);

/** Whether Dataverse would call the step for a change of these columns. */
export const listensTo = ({ message, filter }: PluginStep, columns: string[]): boolean =>
    message !== "Update" || !filter.length || columns.some((name) => filter.includes(name));

/** A column without a value is emptied, which is a change like every other. Problems also stand under "record" and "columns". */
export function prepareChange({ message, table }: ChangeStep, record: string | null, columns: TypedInput[]): Prepared {
    const problems: Prepared["problems"] = {};
    const named = columns.flatMap((column, index) => {
        if (!column.name) return [];
        const { name, type, table: of } = column;
        if (!column.value?.trim()) return [{ name, type, table: of, value: null }];
        const problem = problemOf(column);
        if (problem) problems[index] = problem;
        return [{ name, type, table: of, value: problem ? null : written(column) }];
    });
    if (message !== "Create" && !record) problems.record = "id";
    if (message !== "Delete" && !named.length) problems.columns = "columns";
    return { inputs: targetOf(message, table, record, named), problems };
}

const FORMATTED = "@OData.Community.Display.V1.FormattedValue";

/** What a record holds, by the name of the column. Null for an empty one. */
export type RecordValues = (column: Field) => string | null;

export async function loadValues(client: DataverseClient, table: string, id: string): Promise<RecordValues> {
    const row = (await client.getJson(`${(await loadTable(client, table)).EntitySetName}(${id})`)) as Record<
        string,
        string | number | boolean | null | undefined
    >;
    return ({ name, type }) => {
        const key = type === "EntityReference" ? `_${name}_value` : name;
        const value = row[key] ?? null;
        if (value === null) return null;
        const shown = row[key + FORMATTED];
        if (type === "EntityReference") return String(shown ?? value);
        return type === "Picklist" && shown ? `${value} (${shown})` : String(value);
    };
}
