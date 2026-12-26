/** The step an AI describes for a class that is not registered, and the change it wants to make. */
import { loadColumns } from "../columns";
import type { Input } from "../helper";
import { similarTo } from "../names";
import type { DataverseClient } from "../ports";
import { loadTable } from "../records";
import { changesRecord, loadMessage, STAGES, targetOf, type PluginStep, type Stage, type StepImage } from "../steps";
import { idIn } from "../webApi";
import { checkKeys, isObject, readInputs, type Json } from "./readInputs";

const IMAGES = { PreImage: 0, PostImage: 1, Both: 2 } as const;

function choiceIn<T extends string>(given: Json, name: string, choices: T[], owner: string): T {
    const found = choices.find((each) => each === given[name]);
    if (!found) throw new Error(`${owner}: ${name} must be one of ${choices.join(", ")}.`);
    return found;
}

function textIn(given: Json, name: string, owner: string): string {
    const value = given[name];
    if (typeof value !== "string" || !value.trim()) throw new Error(`${owner} needs ${name}, a text.`);
    return value.trim();
}

function readImage(given: unknown): StepImage {
    if (!isObject(given)) throw new Error("trigger: every image must be an object like { alias, type, columns }.");
    checkKeys(given, ["alias", "type", "columns"], "An image");
    const columns = given.columns ?? null;
    if (columns !== null && !(Array.isArray(columns) && columns.every((each) => typeof each === "string")))
        throw new Error("An image: columns must be a list of names.");
    return {
        alias: textIn(given, "alias", "An image"),
        type: IMAGES[choiceIn(given, "type", Object.keys(IMAGES) as Array<keyof typeof IMAGES>, "An image")],
        columns,
    };
}

export async function readTrigger(client: DataverseClient, given: unknown, className: string): Promise<PluginStep> {
    if (!isObject(given)) throw new Error("trigger must be an object like { message, table, stage }.");
    checkKeys(given, ["message", "table", "stage", "async", "images", "configuration"], "trigger");
    const named = textIn(given, "message", "trigger");
    const message = await loadMessage(client, named);
    if (!message) throw new Error(`The environment has no message "${named}".`);
    const table = given.table === undefined ? null : textIn(given, "table", "trigger");
    if (changesRecord(message) && !table) throw new Error(`trigger needs table for ${message}.`);
    if (table) await loadTable(client, table);
    const stage = choiceIn(given, "stage", Object.keys(STAGES) as Stage[], "trigger");
    const { images = [], configuration = null } = given;
    if (!Array.isArray(images)) throw new Error("trigger: images must be a list.");
    if (configuration !== null && typeof configuration !== "string") throw new Error("trigger: configuration must be a text.");
    if (given.async !== undefined && typeof given.async !== "boolean") throw new Error("trigger: async must be true or false.");
    if (given.async && stage !== "PostOperation") throw new Error("trigger: only a step in PostOperation can be async.");
    return {
        id: null,
        name: `${className}: ${message}${table ? ` of ${table}` : ""}`,
        className,
        message,
        table,
        stage,
        isAsync: given.async === true,
        filter: [],
        configuration,
        userId: null,
        images: images.map(readImage),
        isActive: true,
    };
}

/** What the call that sets the step off hands over. */
export async function readChange(client: DataverseClient, step: PluginStep, input: Json): Promise<Input[]> {
    const { message, table } = step;
    const [record, changes, inputs] = [input.record ?? undefined, input.changes ?? undefined, input.inputs ?? undefined];
    if (!changesRecord(step.message)) {
        if (record !== undefined || changes !== undefined)
            throw new Error(`record and changes are for Create, Update and Delete. Give the parameters of ${message} in inputs, with their types.`);
        return readInputs(inputs, null);
    }
    if (inputs !== undefined) throw new Error("A step on Create, Update or Delete takes record and changes in place of inputs.");
    const id = typeof record === "string" ? idIn(record) : null;
    if (message === "Create" && record !== undefined) throw new Error("A new record has no id yet. Leave out record.");
    if (message !== "Create" && !id) throw new Error(`record must be the complete id of the record of ${table} that changes.`);
    if (message === "Delete") {
        if (changes !== undefined) throw new Error("Deleting a record changes no columns. Leave out changes.");
        return targetOf(step, id, []);
    }
    if (!Array.isArray(changes) || !changes.length) throw new Error("changes must be a list of the changed columns, each { name, value }.");
    const columns = await loadColumns(client, table ?? "", message === "Create");
    const unknown = (name: string) => {
        const similar = similarTo(
            name,
            columns.map((column) => column.name),
        );
        return `${table} has no column "${name}" that can be set here.${similar ? ` Do you mean ${similar}?` : ""}`;
    };
    return targetOf(step, id, readInputs(changes, columns, unknown));
}

/** Those a plug-in would look for and not find. */
function missingImages(step: PluginStep, inputs: Input[]): string[] {
    const { message, images, stage } = step;
    const hasRecord = inputs.some(({ name, value }) => (name === "Target" || name === "EntityMoniker") && value);
    const hasBefore = hasRecord && message !== "Create";
    const hasAfter = changesRecord(step.message) && message !== "Delete" && stage === "PostOperation";
    return images.filter(({ type }) => (type !== 1 && !hasBefore) || (type !== 0 && !hasAfter)).map(({ alias }) => alias);
}

/** Why Dataverse would not call the step like this, or would do more than the run. */
export function warningsOfStep(step: PluginStep, inputs: Input[]): string[] {
    const { message, filter, isActive, stage } = step;
    const missing = missingImages(step, inputs);
    const changed = inputs[0]?.items?.map(({ name }) => name) ?? [];
    return [
        ...(isActive ? [] : ["This step is switched off in the environment. The run calls it all the same."]),
        ...(message === "Update" && filter.length && !changed.some((name) => filter.includes(name))
            ? [`Dataverse would not call this step for these changes. It only listens to ${filter.join(", ")}.`]
            : []),
        ...(missing.length ? [`The run has no record for these images, or not from that moment, so the plug-in gets none: ${missing.join(", ")}.`] : []),
        ...(stage === "PostOperation" && !changesRecord(step.message)
            ? [`The run does not carry out ${message} itself, so the plug-in finds the environment as it was before.`]
            : []),
    ];
}
