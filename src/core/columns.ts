/** The columns of a table that a change can set. */
import type { DateBehavior, Field } from "./customApis";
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
    const [rows, lookups, dates] = await Promise.all([
        getRows<ColumnRow>(client, collectionUrl(columns, { select: ["LogicalName", "AttributeType", "DisplayName", "IsValidForCreate", "IsValidForUpdate"] })),
        getRows<{ LogicalName: string; Targets: string[] }>(
            client,
            collectionUrl(`${columns}/Microsoft.Dynamics.CRM.LookupAttributeMetadata`, { select: ["LogicalName", "Targets"] }),
        ),
        getRows<{ LogicalName: string; DateTimeBehavior: { Value: string } }>(
            client,
            collectionUrl(`${columns}/Microsoft.Dynamics.CRM.DateTimeAttributeMetadata`, { select: ["LogicalName", "DateTimeBehavior"] }),
        ),
    ]);
    const targets = new Map(lookups.map(({ LogicalName, Targets }) => [LogicalName, Targets]));
    const behaviors = new Map<string, DateBehavior>(
        dates.flatMap(({ LogicalName, DateTimeBehavior: { Value: behavior } }) =>
            behavior === "DateOnly" || behavior === "TimeZoneIndependent" ? [[LogicalName, behavior]] : [],
        ),
    );
    return rows
        .filter(({ IsValidForCreate, IsValidForUpdate }) => (isNew ? IsValidForCreate : IsValidForUpdate))
        .flatMap(({ LogicalName: name, AttributeType, DisplayName }): Field[] => {
            const type = TYPES[AttributeType];
            const tables = targets.get(name) ?? [];
            const table = (tables.length === 1 && tables[0]) || null;
            const behavior = behaviors.get(name);
            const label = DisplayName?.UserLocalizedLabel?.Label ?? name;
            return type ? [{ name, label, type, table, ...(tables.length > 1 && { tables }), ...(behavior && { behavior }), isOptional: true }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}
