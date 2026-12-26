/** Compares the names of tables and columns in the code of a build with the environment, without running it. */
import { readBuild, type KnownBuild } from "./build";
import { askHelper } from "./helper";
import type { DataverseActions, DataverseClient, FileReader } from "./ports";
import { atOnce, collectionUrl, getRows, textLiteral } from "./webApi";

/** A place in the code that names a table or a column. */
interface Name {
    kind: "table" | "column";
    name: string;
    /** The table of a column. Null where the code does not tell. */
    table: string | null;
    method: string;
    /** Null without a PDB. */
    file: string | null;
    line: number;
}

interface WrongName {
    kind: Name["kind"];
    name: string;
    table: string | null;
    /** The one name of the environment that is spelled almost the same. */
    similar: string | null;
    places: Name[];
}

export interface CheckedNames {
    tables: number;
    columns: number;
    /** Of a column without a table: no table at all has it. */
    wrong: WrongName[];
}

/** So many names fit into one address, and so many questions are open at the same time. */
const NAMES_AT_ONCE = 30;
const QUESTIONS_AT_ONCE = 8;

const loadTables = async (client: DataverseClient): Promise<string[]> =>
    (await getRows<{ LogicalName: string }>(client, collectionUrl("EntityDefinitions", { select: ["LogicalName"] }))).map((row) => row.LogicalName);

const loadColumns = async (client: DataverseClient, table: string): Promise<string[]> =>
    (
        await getRows<{ LogicalName: string }>(
            client,
            collectionUrl(`EntityDefinitions(LogicalName=${textLiteral(table)})/Attributes`, { select: ["LogicalName"] }),
        )
    ).map((row) => row.LogicalName);

/**
 * Those of the names that at least one table has as a column. Hundreds of tables have a column like createdon, and an answer ends after 5,000 rows,
 * so each name comes only once.
 */
async function loadKnown(client: DataverseClient, names: string[]): Promise<string[]> {
    const parts = Array.from({ length: Math.ceil(names.length / NAMES_AT_ONCE) }, (_, index) =>
        names.slice(index * NAMES_AT_ONCE, (index + 1) * NAMES_AT_ONCE),
    );
    const found = await atOnce(QUESTIONS_AT_ONCE, parts, (part) => {
        const values = part.map((name) => `<value>${name}</value>`).join("");
        const condition = `<condition attribute="logicalname" operator="in">${values}</condition>`;
        const fetch = `<fetch distinct="true"><entity name="attribute"><attribute name="logicalname"/><filter>${condition}</filter></entity></fetch>`;
        return getRows<{ logicalname: string }>(client, `attributes?fetchXml=${encodeURIComponent(fetch)}`);
    });
    return found.flat().map((row) => row.logicalname);
}

/** How many letters have to change to make one text of the other. */
function distance(one: string, other: string): number {
    let above = Array.from({ length: other.length + 1 }, (_, index) => index);
    for (let row = 0; row < one.length; row++) {
        const line = [row + 1];
        for (let column = 0; column < other.length; column++) {
            const changed = (above[column] ?? 0) + (one[row] === other[column] ? 0 : 1);
            line.push(Math.min(changed, (above[column + 1] ?? 0) + 1, (line[column] ?? 0) + 1));
        }
        above = line;
    }
    return above.at(-1) ?? 0;
}

function similarTo(name: string, known: string[]): string | null {
    const near = known.map((each) => ({ each, far: distance(name.toLowerCase(), each) })).filter(({ far }) => far <= Math.min(2, name.length / 3));
    const least = Math.min(...near.map(({ far }) => far));
    const [best, ...others] = near.filter(({ far }) => far === least);
    return best && !others.length ? best.each : null;
}

export async function checkNames(files: FileReader, actions: DataverseActions, client: DataverseClient, build: KnownBuild): Promise<CheckedNames> {
    const { names, aliases } = (await askHelper(actions, { do: "names", ...(await readBuild(files, build)) })) as { names: Name[]; aliases: string[] };
    const isTable = (each: Name) => each.kind === "table";
    const columns = names.filter((each) => !isTable(each));
    const tables = await loadTables(client);
    const used = [...new Set(columns.flatMap(({ table }) => (table !== null && tables.includes(table) ? [table] : [])))];
    const columnsOf = new Map(await atOnce(QUESTIONS_AT_ONCE, used, async (table) => [table, await loadColumns(client, table)] as const));
    const loose = [...new Set(columns.flatMap(({ name, table }) => (table === null && !aliases.includes(name) ? [name] : [])))];
    const known = [...(await loadKnown(client, loose)), ...aliases];

    const wrong = new Map<string, WrongName>();
    for (const each of names) {
        const { kind, name, table } = each;
        // Nobody can say anything about the columns of a table that is not there.
        const there = isTable(each) ? tables : table === null ? known : columnsOf.get(table);
        if (!there || there.includes(name)) continue;
        const key = `${kind} ${table ?? ""} ${name}`;
        const before = wrong.get(key);
        if (before) before.places.push(each);
        else wrong.set(key, { kind, name, table, similar: kind === "column" && table === null ? null : similarTo(name, there), places: [each] });
    }
    const count = (each: Name[]) => new Set(each.map(({ name, table }) => `${table ?? ""} ${name}`)).size;
    return { tables: count(names.filter(isTable)), columns: count(columns), wrong: [...wrong.values()] };
}
