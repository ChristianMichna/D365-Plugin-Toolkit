/** The Custom APIs of the environment that belong to a build. */
import { INPUT_TYPES, type InputType } from "./helper";
import type { DataverseClient } from "./ports";
import { collectionUrl, getRows, textLiteral } from "./webApi";

/** Of a date that is no moment: only a day, or the same time on the clock everywhere. */
export type DateBehavior = "DateOnly" | "TimeZoneIndependent";

export interface Field {
    name: string;
    label: string;
    type: InputType;
    /** The table of a record. Null where the definition leaves it open. */
    table: string | null;
    /** The ones to choose from, where they are known. */
    tables?: string[];
    isOptional: boolean;
    behavior?: DateBehavior;
}

export interface CustomApi {
    name: string;
    label: string;
    className: string;
    fields: Field[];
}

interface ApiRow {
    uniquename: string;
    displayname: string | null;
    bindingtype: number;
    boundentitylogicalname: string | null;
    PluginTypeId: { typename: string };
    CustomAPIRequestParameters: Array<{ uniquename: string; displayname: string | null; type: number; isoptional: boolean; logicalentityname: string | null }>;
}

const BOUND_TO_RECORD = 1;

export async function loadCustomApis(client: DataverseClient, assembly: string): Promise<CustomApi[]> {
    const rows = await getRows<ApiRow>(
        client,
        collectionUrl("customapis", {
            select: ["uniquename", "displayname", "bindingtype", "boundentitylogicalname"],
            expand: ["PluginTypeId($select=typename)", "CustomAPIRequestParameters($select=uniquename,displayname,type,isoptional,logicalentityname)"],
            filter: `PluginTypeId/assemblyname eq ${textLiteral(assembly)}`,
        }),
    );
    return rows
        .map((row) => {
            const fields = row.CustomAPIRequestParameters.map((parameter): Field => ({
                name: parameter.uniquename,
                label: parameter.displayname ?? parameter.uniquename,
                type: INPUT_TYPES[parameter.type] ?? "String",
                table: parameter.logicalentityname,
                isOptional: parameter.isoptional,
            }));
            // Dataverse hands the record an API is bound to over as "Target", without a parameter of its own.
            const target: Field = { name: "Target", label: "Target", type: "EntityReference", table: row.boundentitylogicalname, isOptional: false };
            return {
                name: row.uniquename,
                label: row.displayname ?? row.uniquename,
                className: row.PluginTypeId.typename,
                fields: row.bindingtype === BOUND_TO_RECORD ? [target, ...fields] : fields,
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}
