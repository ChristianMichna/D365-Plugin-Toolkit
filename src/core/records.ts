/** Finds a record for an input. */
import { messageOf, ProblemError } from "./errors";
import type { DataverseClient } from "./ports";
import { collectionUrl, getRows, textLiteral } from "./webApi";

export interface FoundRecord {
    id: string;
    name: string;
}

interface TableRow {
    EntitySetName: string;
    PrimaryNameAttribute: string | null;
    PrimaryIdAttribute: string;
}

const MOST = 20;
const ID = /^\{?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}?$/i;

/** @param text Part of the name, or an id. Empty for the first ones. */
export async function findRecords(client: DataverseClient, table: string, text: string): Promise<FoundRecord[]> {
    const { EntitySetName: set, PrimaryNameAttribute: name, PrimaryIdAttribute: key } = await loadTable(client, table);
    const id = ID.exec(text.trim())?.[1];
    const filter = id ? `${key} eq ${id}` : name && text.trim() ? `contains(${name},${textLiteral(text.trim())})` : undefined;
    const rows = await getRows<Record<string, string | null>>(
        client,
        collectionUrl(set, { select: name ? [key, name] : [key], ...(filter && { filter }), ...(name && { order: name }), top: MOST }),
    );
    return rows.map((row) => ({ id: row[key] ?? "", name: (name && row[name]) || (row[key] ?? "") }));
}

async function loadTable(client: DataverseClient, table: string): Promise<TableRow> {
    try {
        const url = `EntityDefinitions(LogicalName=${encodeURIComponent(textLiteral(table))})?$select=EntitySetName,PrimaryNameAttribute,PrimaryIdAttribute`;
        return (await client.getJson(url)) as TableRow;
    } catch (error) {
        throw messageOf(error).includes("does not exist") ? new ProblemError("noTable", table) : error;
    }
}
