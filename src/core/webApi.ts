/** Building addresses of the Web API and reading their answers. */
import { ProblemError } from "./errors";
import type { DataverseClient } from "./ports";

/** What Dataverse shows for a value: the name of a record, the label of a choice. It only comes when the request asks for it, as PPTB does. */
export const SHOWN_VALUE = "OData.Community.Display.V1.FormattedValue";

/** A text inside an OData filter. */
export const textLiteral = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/** The id in a text, with or without braces, or null. */
export const idIn = (text: string): string | null => /^\{?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}?$/i.exec(text.trim())?.[1] ?? null;

/** Where the app shows a record. The user has typed the address of the environment, with or without a slash at the end. */
export const recordUrl = (environment: string, table: string, id: string): string =>
    `${environment.replace(/\/+$/, "")}/main.aspx?pagetype=entityrecord&etn=${encodeURIComponent(table)}&id=${encodeURIComponent(id)}`;

interface Query {
    select: string[];
    expand?: string[];
    filter?: string;
    order?: string;
    top?: number;
}

export function collectionUrl(set: string, { select, expand, filter, order, top }: Query): string {
    const parts = [`$select=${select.join(",")}`];
    if (expand) parts.push(`$expand=${expand.join(",")}`);
    if (filter) parts.push(`$filter=${encodeURIComponent(filter)}`);
    if (order) parts.push(`$orderby=${encodeURIComponent(order)}`);
    if (top) parts.push(`$top=${top}`);
    return `${set}?${parts.join("&")}`;
}

/** Asks for every item, but only for so many at the same time. The answers have the order of the items. */
export async function atOnce<Item, Answer>(limit: number, items: Item[], ask: (item: Item) => Promise<Answer>): Promise<Answer[]> {
    const answers: Answer[] = [];
    const waiting = items.entries();
    const work = async () => {
        for (const [index, item] of waiting) answers[index] = await ask(item);
    };
    await Promise.all(Array.from({ length: limit }, work));
    return answers;
}

/** The rows of one answer. PPTB turns what it cannot read into an empty object, so an answer without rows is an error. */
export async function getRows<T>(client: DataverseClient, url: string): Promise<T[]> {
    const { value } = (await client.getJson(url)) as { value?: T[] };
    if (!value) throw new ProblemError("incomplete", `The answer of Dataverse is incomplete: ${url}`);
    return value;
}
