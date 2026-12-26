/** Building addresses of the Web API and reading their answers. */
import { ProblemError } from "./errors";
import type { DataverseClient } from "./ports";

/** A text inside an OData filter. */
export const textLiteral = (value: string): string => `'${value.replaceAll("'", "''")}'`;

/** The id in a text, with or without braces, or null. */
export const idIn = (text: string): string | null => /^\{?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\}?$/i.exec(text.trim())?.[1] ?? null;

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
    if (order) parts.push(`$orderby=${order}`);
    if (top) parts.push(`$top=${top}`);
    return `${set}?${parts.join("&")}`;
}

/** The rows of one answer. PPTB turns what it cannot read into an empty object, so an answer without rows is an error. */
export async function getRows<T>(client: DataverseClient, url: string): Promise<T[]> {
    const { value } = (await client.getJson(url)) as { value?: T[] };
    if (!value) throw new ProblemError("incomplete", `The answer of Dataverse is incomplete: ${url}`);
    return value;
}
