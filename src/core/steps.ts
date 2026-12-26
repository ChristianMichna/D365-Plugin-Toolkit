/** The steps of the environment that call the classes of a build. */
import type { Input } from "./helper";
import type { DataverseClient } from "./ports";
import { loadTable } from "./records";
import { atOnce, collectionUrl, getRows, textLiteral } from "./webApi";

export const STAGES = { PreValidation: 10, PreOperation: 20, PostOperation: 40 } as const;
export type Stage = keyof typeof STAGES;

export interface StepImage {
    alias: string;
    /** 0 from before the change, 1 from after it, 2 both. */
    type: 0 | 1 | 2;
    /** Null for all. */
    columns: string[] | null;
}

export interface PluginStep {
    /** Null for one that is only tried and not registered. */
    id: string | null;
    name: string;
    className: string;
    message: string;
    /** Null where the message has none. */
    table: string | null;
    /** The column with the id of the table. */
    key: string | null;
    stage: Stage;
    isAsync: boolean;
    /** Dataverse calls it only when one of these columns is among the changed ones. Empty for every change. */
    filter: string[];
    configuration: string | null;
    /** Whom it runs as. Null for the user who makes the change. */
    userId: string | null;
    images: StepImage[];
    isActive: boolean;
}

interface StepRow {
    sdkmessageprocessingstepid: string;
    name: string | null;
    stage: number;
    mode: number;
    statecode: number;
    filteringattributes: string | null;
    configuration: string | null;
    _impersonatinguserid_value: string | null;
    plugintypeid: { typename: string };
    sdkmessageid: { name: string };
    sdkmessagefilterid: { primaryobjecttypecode: string } | null;
    sdkmessageprocessingstepid_sdkmessageprocessingstepimage: Array<{ entityalias: string; imagetype: StepImage["type"]; attributes: string | null }>;
}

const namesIn = (list: string | null): string[] => list?.split(",").filter(Boolean) ?? [];

const stageOf = (number: number) => (Object.keys(STAGES) as Stage[]).find((name) => STAGES[name] === number);

const TABLES_AT_ONCE = 8;

export async function loadSteps(client: DataverseClient, assembly: string): Promise<PluginStep[]> {
    const rows = await getRows<StepRow>(
        client,
        collectionUrl("sdkmessageprocessingsteps", {
            select: ["sdkmessageprocessingstepid", "name", "stage", "mode", "statecode", "filteringattributes", "configuration", "_impersonatinguserid_value"],
            expand: [
                "plugintypeid($select=typename)",
                "sdkmessageid($select=name)",
                "sdkmessagefilterid($select=primaryobjecttypecode)",
                "sdkmessageprocessingstepid_sdkmessageprocessingstepimage($select=entityalias,imagetype,attributes)",
            ],
            filter: `plugintypeid/assemblyname eq ${textLiteral(assembly)}`,
        }),
    );
    const tableOf = ({ sdkmessagefilterid }: StepRow) => {
        const table = sdkmessagefilterid?.primaryobjecttypecode;
        return table && table !== "none" ? table : null;
    };
    const tables = [...new Set(rows.flatMap((row) => tableOf(row) ?? []))];
    const keys = new Map(await atOnce(TABLES_AT_ONCE, tables, async (table) => [table, (await loadTable(client, table)).PrimaryIdAttribute] as const));
    return rows
        .flatMap((row): PluginStep[] => {
            // The one step Dataverse makes itself for a Custom API is in no stage of these.
            const stage = stageOf(row.stage);
            const table = tableOf(row);
            const message = row.sdkmessageid.name;
            const className = row.plugintypeid.typename;
            const step = {
                id: row.sdkmessageprocessingstepid,
                name: row.name ?? `${className}: ${message}${table ? ` of ${table}` : ""}`,
                className,
                message,
                table,
                key: (table && keys.get(table)) ?? null,
                isAsync: row.mode === 1,
                filter: namesIn(row.filteringattributes),
                configuration: row.configuration,
                userId: row._impersonatinguserid_value,
                images: row.sdkmessageprocessingstepid_sdkmessageprocessingstepimage.map(({ entityalias, imagetype, attributes }) => ({
                    alias: entityalias,
                    type: imagetype,
                    columns: attributes ? namesIn(attributes) : null,
                })),
                isActive: row.statecode === 0,
            };
            return stage ? [{ ...step, stage }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

/** The messages whose change the helper can make itself. */
export const isChange = ({ message, table }: PluginStep): boolean => table !== null && ["Create", "Update", "Delete"].includes(message);

/**
 * What Dataverse hands over for a change.
 * @param record The id. Null for a new one.
 */
export function targetOf({ message, table }: PluginStep, record: string | null, changes: Input[]): Input[] {
    const target = { name: "Target", table: table ?? "", value: record };
    return [message === "Delete" ? { ...target, type: "EntityReference" } : { ...target, type: "Entity", items: changes }];
}
