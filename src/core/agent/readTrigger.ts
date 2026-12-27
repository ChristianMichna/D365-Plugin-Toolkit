/** The step an AI describes for a class that is not registered, and the change it wants to make. */
import { listensTo } from "../change";
import { loadColumns } from "../columns";
import type { Input } from "../helper";
import { similarTo } from "../names";
import type { DataverseClient } from "../ports";
import { loadTable } from "../records";
import {
    changesRecord,
    IMAGE_TYPES,
    imagesOf,
    lacksOf,
    loadMessage,
    namesRecord,
    STAGES,
    targetOf,
    type PluginStep,
    type Stage,
    type StepImage,
} from "../steps";
import { idIn } from "../webApi";
import { checkKeys, isObject, readInputs, type Json } from "./readInputs";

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
        type: IMAGE_TYPES.indexOf(choiceIn(given, "type", [...IMAGE_TYPES], "An image")) as StepImage["type"],
        columns,
    };
}

export async function readTrigger(client: DataverseClient, given: unknown, className: string): Promise<PluginStep> {
    if (!isObject(given)) throw new Error("trigger must be an object like { message, table, stage }.");
    checkKeys(given, ["message", "table", "stage", "async", "images", "configuration"], "trigger");
    const named = textIn(given, "message", "trigger");
    const message = await loadMessage(client, named);
    if (!message) throw new Error(`The environment has no message "${named}".`);
    const table = (given.table ?? null) === null ? null : textIn(given, "table", "trigger");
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
    if (!table)
        throw new Error("This step is registered for every table. Name its class in target, and describe the step in trigger, with the table to run it for.");
    if (inputs !== undefined) throw new Error("A step on Create, Update or Delete takes record and changes in place of inputs.");
    const id = typeof record === "string" ? idIn(record) : null;
    if (message === "Create" && record !== undefined)
        throw new Error(`Nothing is there yet that Create could change. Leave out record. To choose the id, name the id column of ${table} in changes.`);
    if (message !== "Create" && !id) throw new Error(`record must be the complete id of the record of ${table} that changes.`);
    if (message === "Delete") {
        if (changes !== undefined) throw new Error("Deleting a record changes no columns. Leave out changes.");
        return targetOf(message, table, id, []);
    }
    if (!Array.isArray(changes) || !changes.length) throw new Error("changes must be a list of the changed columns, each { name, value }.");
    const columns = await loadColumns(client, table, message === "Create");
    const unknown = (name: string) => {
        const similar = similarTo(
            name,
            columns.map((column) => column.name),
        );
        return `${table} has no column "${name}" that can be set here.${similar ? ` Do you mean ${similar}?` : ""}`;
    };
    return targetOf(message, table, id, readInputs(changes, columns, unknown));
}

/** In the Target of a new record from PreOperation on. */
const SET_BY_DATAVERSE = ["ownerid", "owninguser", "owningbusinessunit", "statecode", "statuscode", "createdby", "createdon", "modifiedby", "modifiedon"];

/** Why Dataverse would not call the step like this, or would do more than the run. */
export function warningsOfStep(step: PluginStep, inputs: Input[]): string[] {
    const { message, filter, isActive, stage } = step;
    const missing = imagesOf(step, namesRecord(inputs)).flatMap(({ alias, moment, isMissing }) => (isMissing ? [`${alias} (${moment})`] : []));
    const changed = inputs[0]?.items?.map(({ name }) => name) ?? [];
    const gap = lacksOf(step);
    const lacks = [
        ...(gap === "system" ? SET_BY_DATAVERSE.filter((name) => !changed.includes(name)) : []),
        ...(gap ? ["default values of other columns"] : []),
    ];
    return [
        ...(isActive ? [] : ["This step is switched off in the environment. The run calls it all the same."]),
        ...(!listensTo(step, changed) ? [`Dataverse would not call this step for these changes. It only listens to ${filter.join(", ")}.`] : []),
        ...(missing.length ? [`The run has no record from that moment for these images, so the plug-in does not get them: ${missing.join(", ")}.`] : []),
        ...(lacks.length ? [`Unlike in Dataverse, the Target lacks ${lacks.join(", ")}. Code that reads them here is not wrong.`] : []),
        ...(stage === "PostOperation" && !changesRecord(step.message)
            ? [`The run does not carry out ${message} itself, so the plug-in finds the environment as it was before.`]
            : []),
    ];
}
