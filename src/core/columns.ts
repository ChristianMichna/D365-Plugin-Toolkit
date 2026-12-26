/** The columns of a table that a change can set. */
import type { Field } from "./customApis";
import type { InputType } from "./helper";
import type { DataverseClient } from "./ports";
import { collectionUrl, getRows, textLiteral } from "./webApi";

/** By the types of the metadata. What is missing here cannot be entered, such as files and choices with several values. */
const TYPES: Record<string, InputType> = {
    Boolean: "Boolean",
    Customer: "EntityReference",
    DateTime: "DateTime",
    Decimal: "Decimal",
    Double: "Float",
    Integer: "Integer",
    Lookup: "EntityReference",
    Memo: "String",
    Money: "Money",
    Owner: "EntityReference",
    Picklist: "Picklist",
    State: "Picklist",
    Status: "Picklist",
    String: "String",
    Uniqueidentifier: "Guid",
};

interface ColumnRow {
    LogicalName: string;
    AttributeType: string;
    IsValidForCreate: boolean;
    IsValidForUpdate: boolean;
    DisplayName: { UserLocalizedLabel: { Label: string } | null } | null;
}

/** @param isNew Whether the change makes a new record. It can set others than a later one. */
export async function loadColumns(client: DataverseClient, table: string, isNew: boolean): Promise<Field[]> {
    const columns = `EntityDefinitions(LogicalName=${textLiteral(table)})/Attributes`;
    const [rows, lookups] = await Promise.all([
        getRows<ColumnRow>(client, collectionUrl(columns, { select: ["LogicalName", "AttributeType", "DisplayName", "IsValidForCreate", "IsValidForUpdate"] })),
        getRows<{ LogicalName: string; Targets: string[] }>(
            client,
            collectionUrl(`${columns}/Microsoft.Dynamics.CRM.LookupAttributeMetadata`, { select: ["LogicalName", "Targets"] }),
        ),
    ]);
    const targets = new Map(lookups.map(({ LogicalName, Targets }) => [LogicalName, Targets]));
    return rows
        .filter(({ IsValidForCreate, IsValidForUpdate }) => (isNew ? IsValidForCreate : IsValidForUpdate))
        .flatMap(({ LogicalName: name, AttributeType, DisplayName }): Field[] => {
            const type = TYPES[AttributeType];
            // Which table it is, is only sure when there is one.
            const [only, ...others] = targets.get(name) ?? [];
            const table = only && !others.length ? only : null;
            return type ? [{ name, label: DisplayName?.UserLocalizedLabel?.Label ?? name, type, table, isOptional: true }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}
