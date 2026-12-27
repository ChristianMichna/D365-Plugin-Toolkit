/** The steps of the environment that call the classes of a build. */
import type { Input } from "./helper";
import type { DataverseClient } from "./ports";
import { collectionUrl, getRows, textLiteral } from "./webApi";

export const STAGES = { PreValidation: 10, PreOperation: 20, PostOperation: 40 } as const;
export type Stage = keyof typeof STAGES;

/** Dataverse deletes as the system, so from the transaction on a step finds that user. */
export const runsAsSystem = ({ message, stage, userId }: PluginStep): boolean => message === "Delete" && stage !== "PreValidation" && userId === null;

/** What the Target of a new record has in Dataverse and lacks in a run. Everything else of a change is there. */
export const lacksOf = ({ message, stage }: PluginStep): "system" | "defaults" | null =>
    message !== "Create" ? null : stage === "PreOperation" ? "system" : "defaults";

/** By the number Dataverse gives them. */
export const IMAGE_TYPES = ["PreImage", "PostImage", "Both"] as const;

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
    stage: Stage;
    isAsync: boolean;
    /** Dataverse calls it only when one of these columns is among the changed ones. Empty for every change. */
    filter: string[];
    configuration: string | null;
    /** Whom it is registered for. Null for the user who makes the change. */
    userId: string | null;
    images: StepImage[];
    isActive: boolean;
}

/** What a step has to be registered for, so that Dataverse calls its class. */
export type Trigger = Pick<PluginStep, "message" | "table" | "stage">;

const defaultName = (className: string, { message, table }: Pick<Trigger, "message" | "table">) => `${className}: ${message}${table ? ` of ${table}` : ""}`;

/** For a class that is not registered, or not like this. */
export const describeStep = (className: string, { message, table, stage }: Trigger): PluginStep => ({
    id: null,
    name: defaultName(className, { message, table }),
    className,
    message,
    table,
    stage,
    isAsync: false,
    filter: [],
    configuration: null,
    userId: null,
    images: [],
    isActive: true,
});

/** What such a step was described with. Null for a registered one. */
export const triggerOf = (step: PluginStep | null): Trigger | null =>
    step && step.id === null ? { message: step.message, table: step.table, stage: step.stage } : null;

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

const namesIn = (list: string | null): string[] => list?.split(",").flatMap((name) => name.trim() || []) ?? [];

const stageOf = (number: number) => (Object.keys(STAGES) as Stage[]).find((name) => STAGES[name] === number);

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
    return rows
        .flatMap((row): PluginStep[] => {
            // The one step Dataverse makes itself for a Custom API is in no stage of these.
            const stage = stageOf(row.stage);
            const table = tableOf(row);
            const message = row.sdkmessageid.name;
            const className = row.plugintypeid.typename;
            const step = {
                id: row.sdkmessageprocessingstepid,
                name: row.name?.trim() || defaultName(className, { message, table }),
                className,
                message,
                table,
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

/** The message the way the environment spells it. */
export async function loadMessage(client: DataverseClient, name: string): Promise<string | null> {
    const url = collectionUrl("sdkmessages", { select: ["name"], filter: `name eq ${textLiteral(name)}` });
    return (await getRows<{ name: string }>(client, url))[0]?.name ?? null;
}

/** The messages whose change the helper can make itself. */
export const changesRecord = (message: string): boolean => ["Create", "Update", "Delete"].includes(message);

/**
 * What Dataverse hands over for a change.
 * @param record The id. Null for a new one.
 */
export function targetOf(message: string, table: string, record: string | null, changes: Input[]): Input[] {
    const target = { name: "Target", table, value: record };
    return [message === "Delete" ? { ...target, type: "EntityReference" } : { ...target, type: "Entity", items: changes }];
}

/** The record the inputs name. SetState calls its record EntityMoniker. */
export const namesRecord = (inputs: Array<Pick<Input, "name" | "value">>): boolean =>
    inputs.some(({ name, value }) => (name === "Target" || name === "EntityMoniker") && Boolean(value));

export interface ImageOfRun {
    alias: string;
    moment: "PreImage" | "PostImage";
    columns: string[] | null;
    /** The run has no record from that moment, so that the plug-in would look for it in vain. */
    isMissing: boolean;
}

/** What a run makes of the images of a step. One for both moments is there twice. */
export function imagesOf({ message, images, stage }: PluginStep, hasRecord: boolean): ImageOfRun[] {
    const hasBefore = hasRecord && message !== "Create";
    const hasAfter = changesRecord(message) && message !== "Delete" && stage === "PostOperation";
    return images.flatMap(({ alias, type, columns }): ImageOfRun[] => [
        ...(type !== 1 ? [{ alias, moment: "PreImage" as const, columns, isMissing: !hasBefore }] : []),
        ...(type !== 0 ? [{ alias, moment: "PostImage" as const, columns, isMissing: !hasAfter }] : []),
    ]);
}
