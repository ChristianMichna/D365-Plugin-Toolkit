/** The tables of the environment. */
import type { DataverseClient } from "./ports";
import { collectionUrl, getRows } from "./webApi";

export interface Table {
    /** Its logical name. */
    name: string;
    label: string;
}

interface TableRow {
    LogicalName: string;
    DisplayName: { UserLocalizedLabel: { Label: string } | null } | null;
}

export async function loadTables(client: DataverseClient): Promise<Table[]> {
    const rows = await getRows<TableRow>(client, collectionUrl("EntityDefinitions", { select: ["LogicalName", "DisplayName"] }));
    return rows
        .map(({ LogicalName: name, DisplayName }) => ({ name, label: DisplayName?.UserLocalizedLabel?.Label ?? name }))
        .sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
}
