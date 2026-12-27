/** Dataverse, the disk and PPTB in memory. It knows the queries of the tool and refuses every other one. */
import { strFromU8, strToU8, unzipSync } from "fflate";
import type { HelperRequest } from "../../core/helper";
import type { DataverseActions, DataverseClient, Environment, LocalStore, ProjectFiles } from "../../core/ports";
import type { RawRecording } from "../../core/recording";
import { pack, unpack } from "../../core/wire";
import { createFakeLocal } from "./fakeLocal";
import { click, correct, demoWorld, inCall, ROOT, type FakeWorld } from "./demoWorld";

const wait = (ms: number) => (ms ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** Time enough to read the code of the run that has failed. */
const CORRECTED_AFTER_MS = 3000;
const ORGANIZATION_ID = "6f1c2a40-0000-4000-8000-0000000000f6";
const HELPER_ID = "6f1c2a40-0000-4000-8000-0000000050f7";

type Row = Record<string, unknown>;

/** Only what was asked for, so that a forgotten column shows. */
const select = (row: Row, columns: string): Row => Object.fromEntries(columns.split(",").map((column) => [column, row[column] ?? null]));

function expand(row: Row, list: string): Row {
    const expanded = [...list.matchAll(/(\w+)\(\$select=([\w,]+)\)/g)].map(([, name = "", columns = ""]): [string, unknown] => {
        const value = row[name];
        if (value === null) return [name, null];
        return [name, Array.isArray(value) ? value.map((each: Row) => select(each, columns)) : select(value as Row, columns)];
    });
    return Object.fromEntries(expanded);
}

function matches(row: Row, filter: string): boolean {
    const contains = /^contains\((\w+),'(.*)'\)$/.exec(filter);
    if (contains)
        return String(row[contains[1] ?? ""])
            .toLowerCase()
            .includes((contains[2] ?? "").replaceAll("''", "'").toLowerCase());
    const filled = /^(\w+) ne null$/.exec(filter)?.[1];
    if (filled) return row[filled] !== null;
    const start = /^startswith\((\w+),'(.*)'\)$/.exec(filter);
    if (start) return String(row[start[1] ?? ""]).startsWith(start[2] ?? "");
    const equals = /^([\w/]+) eq (?:'(.*)'|([\w-]+))$/.exec(filter);
    if (!equals) throw new Error(`The demo does not know this filter: ${filter}`);
    const value = (equals[1] ?? "").split("/").reduce<unknown>((within, name) => (within as Row)[name], row);
    const wanted = equals[2]?.replaceAll("''", "'") ?? equals[3];
    return String(value).toLowerCase() === wanted?.toLowerCase();
}

function createClient(world: FakeWorld): DataverseClient {
    const rowsOf = (set: string): Row[] => {
        if (set === "solutions") return world.helper ? [{ solutionid: HELPER_ID, uniquename: "plugkit_helper", version: world.helper }] : [];
        if (set === "organizations") return [{ organizationid: ORGANIZATION_ID, plugintracelogsetting: world.plugintracelogsetting }];
        if (set === "plugintracelogs") return world.log;
        if (set === "annotations") return world.notes;
        if (set === "customapis") return world.customApis;
        if (set === "EntityDefinitions")
            return Object.keys(world.columns).map((LogicalName) => ({
                LogicalName,
                DisplayName: { UserLocalizedLabel: { Label: LogicalName.replace(/^./, (first) => first.toUpperCase()) } },
            }));
        if (set === "sdkmessages") return world.messages;
        if (set === "sdkmessageprocessingsteps") return world.steps;
        const [, table, kind] =
            /^EntityDefinitions\(LogicalName='(\w+)'\)\/Attributes(?:\/Microsoft\.Dynamics\.CRM\.(Lookup|DateTime)AttributeMetadata)?$/.exec(set) ?? [];
        const columns = table === undefined ? [] : (world.columns[table] ?? []);
        if (kind === "Lookup")
            return columns.flatMap((LogicalName) => (world.lookups[LogicalName] ? [{ LogicalName, Targets: world.lookups[LogicalName] }] : []));
        if (kind)
            return columns
                .filter((name) => world.types[name] === "DateTime")
                .map((LogicalName) => ({ LogicalName, DateTimeBehavior: { Value: world.behaviors[LogicalName] ?? "UserLocal" } }));
        if (table !== undefined)
            return columns.map((LogicalName) => ({
                LogicalName,
                AttributeType: world.types[LogicalName] ?? "String",
                IsValidForCreate: true,
                IsValidForUpdate: !world.onlyForNew.includes(LogicalName),
                DisplayName: { UserLocalizedLabel: null },
            }));
        const stored = Object.values(world.tables).find((each) => each.set === set);
        if (!stored) throw new Error(`Resource not found for the segment '${set}'.`);
        return stored.rows;
    };
    return {
        async getJson(url) {
            await wait(world.delayMs);
            const [path = "", query] = url.split("?");
            const options = new URLSearchParams(query);
            const fetch = options.get("fetchXml");
            if (fetch && path === "attributes") {
                const wanted = [...fetch.matchAll(/<value>(\w+)<\/value>/g)].map(([, name = ""]) => name);
                const known = Object.values(world.columns).flat();
                return { value: wanted.filter((name) => known.includes(name)).map((logicalname) => ({ logicalname })) };
            }
            const name = /^EntityDefinitions\(LogicalName='(.+)'\)$/.exec(decodeURIComponent(path))?.[1];
            if (name !== undefined) {
                const table = world.tables[name];
                if (!table) throw new Error(`Could not find an entity with name ${name}: the entity with a name = '${name}' does not exist.`);
                return select({ EntitySetName: table.set, PrimaryNameAttribute: table.name, PrimaryIdAttribute: table.key }, options.get("$select") ?? "");
            }
            const [, set = "", id] = /^(\w+)\(([\w-]+)\)$/.exec(path) ?? [];
            if (id) {
                const { key, rows } = Object.values(world.tables).find((table) => table.set === set) ?? { key: "", rows: [] };
                const row = rows.find((each) => each[key] === id);
                if (!row) throw new Error(`${set} With Id = ${id} Does Not Exist`);
                // As it is now. What changes later only another query knows.
                return { ...row };
            }
            const filter = options.get("$filter");
            const rows = rowsOf(path).filter(
                (row) => !filter || filter.split(" and ").every((part) => part.split(" or ").some((either) => matches(row, either))),
            );
            const [order, direction] = options.get("$orderby")?.split(" ") ?? [];
            if (order) rows.sort((a, b) => String(a[order]).localeCompare(String(b[order])) * (direction === "desc" ? -1 : 1));
            const found = rows.slice(0, Number(options.get("$top") ?? rows.length));
            return { value: found.map((row) => ({ ...select(row, options.get("$select") ?? ""), ...expand(row, options.get("$expand") ?? "") })) };
        },
    };
}

/** The error a trial run ends with, the way PPTB hands it over. */
const refusal = (text: string) => new Error(`Failed to execute action: ${text}`);

function answer(world: FakeWorld, request: HelperRequest): string {
    const nameOf = (file: string) => atob(file);
    if (request.do === "describe") {
        const name = nameOf(request.assembly);
        const classes = world.classes[name];
        if (!classes) throw new Error("The DLL cannot be read.");
        const missing = world.needs.filter((need) => !request.dependencies.map(nameOf).includes(need));
        return JSON.stringify({ assembly: name, version: "1.5.0.0", classes, missing });
    }
    if (request.do === "names") return world.names;
    if (request.do === "listen") {
        const like = world.steps.find(({ sdkmessageprocessingstepid }) => sdkmessageprocessingstepid === request.step.id);
        if (!like) throw new Error("There is no such step.");
        if (world.refusesNotes) throw new Error("The attachment is not a valid file type.");
        const plugintypeid = { typename: "PluginToolkit.Listen", assemblyname: "PluginToolkit.Helper" };
        world.steps.push({ ...like, sdkmessageprocessingstepid: request.listener, configuration: request.step.id, enablepluginprofiler: false, plugintypeid });
        return "{}";
    }
    world.asked.push(request);
    const { message, inputs } = request.call ? inCall(request.call) : request;
    const run = world.runs.find(
        ({ className, record, fits }) =>
            className === request.className && (!record || inputs.some(({ value }) => value === record)) && (fits?.(message, inputs) ?? true),
    );
    if (!run) throw new Error("The demo has no recording for this input.");
    if (world.isCorrected && run.recording.includes('"error": {')) setTimeout(() => correct(world), CORRECTED_AFTER_MS);
    const recording = run.adapt?.(run.recording, { message, inputs, stage: request.step?.stage ?? 30 }) ?? run.recording;
    const { events } = JSON.parse(recording) as RawRecording;
    // What the code writes sets the steps off that listen to it, and Dataverse logs them although it takes the run back.
    for (const [kind, , message, table] of events)
        for (const { sdkmessageprocessingstepid: id, sdkmessageid, sdkmessagefilterid } of world.steps)
            if (kind === "c" && sdkmessageid.name === message && sdkmessagefilterid?.primaryobjecttypecode === table)
                click(world, id, null, { depth: 2, isOfTrial: true });
    return recording;
}

function createActions(world: FakeWorld): DataverseActions {
    return {
        async execute(name, parameters) {
            await wait(world.delayMs * 4);
            if (name === "ImportSolution") {
                const file = unzipSync(strToU8(atob(parameters.CustomizationFile as string), true));
                world.helper = /<Version>(.+)<\/Version>/.exec(strFromU8(file["solution.xml"] ?? new Uint8Array()))?.[1] ?? null;
                return {};
            }
            if (name !== "plugkit_Run" || !world.helper) throw new Error(`Resource not found for the segment '${name}'.`);
            const request = unpack(parameters.Request as string) as HelperRequest & { helper: string };
            if (request.helper !== world.helper) throw refusal(`PTK1-VERSION:${world.helper}`);
            // What a run on the computer of the user asks for. The fake program knows the answers.
            const result = ["context", "calls"].includes(request.do) ? `{"Response":""}` : answer(world, request);
            const packed = pack(JSON.parse(result)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
            const stays = request.do !== "run" || (request.keep && !result.includes(`"error": {`));
            if (stays) return { Answer: packed };
            throw refusal(`PTK1:${packed}`);
        },
        async update(table, id, columns) {
            await wait(world.delayMs);
            const step = world.steps.find(({ sdkmessageprocessingstepid }) => sdkmessageprocessingstepid === id);
            if (table === "organization" && id === ORGANIZATION_ID) Object.assign(world, columns);
            else if (table === "sdkmessageprocessingstep" && step) Object.assign(step, columns);
            else throw new Error(`${table} With Id = ${id} Does Not Exist`);
            const recorded = world.steps.find(({ enablepluginprofiler }) => enablepluginprofiler)?.sdkmessageprocessingstepid;
            if (!recorded || world.plugintracelogsetting !== 2 || world.clicksAfterMs === null) return;
            // One of its plug-ins changes another account.
            const save = crypto.randomUUID();
            for (const depth of [1, 2]) setTimeout(() => click(world, recorded, null, { save, depth }), world.clicksAfterMs + depth * 100);
            setTimeout(() => click(world, recorded, "The phone number is not complete."), world.clicksAfterMs * 2);
        },
        async remove(table, id) {
            await wait(world.delayMs * 4);
            const step = world.steps.findIndex(({ sdkmessageprocessingstepid }) => sdkmessageprocessingstepid === id);
            if (table === "sdkmessageprocessingstep" && step >= 0) return void world.steps.splice(step, 1);
            const note = world.notes.findIndex(({ annotationid }) => annotationid === id);
            if (table === "annotation" && note >= 0) return void world.notes.splice(note, 1);
            if (world.steps.some(({ plugintypeid }) => plugintypeid.assemblyname === "PluginToolkit.Helper")) throw new Error("A step still uses the plug-in.");
            if (table !== "solution" || id !== HELPER_ID) throw new Error(`${table} With Id = ${id} Does Not Exist`);
            world.helper = null;
        },
    };
}

function createFiles(world: FakeWorld): ProjectFiles {
    const file = (path: string) => {
        const found = world.files.get(path);
        return found ? Promise.resolve(found) : Promise.reject(new Error(`ENOENT: no such file or directory, open '${path}'`));
    };
    return {
        chooseFolder: () => Promise.resolve(ROOT),
        list(folder) {
            const names = [...world.files.keys()].flatMap((path) => (path.startsWith(`${folder}\\`) ? [path.slice(folder.length + 1)] : []));
            const entries = new Map(names.map((name) => [name.replace(/\\.*/s, ""), name.includes("\\")]));
            return Promise.resolve([...entries].map(([name, isFolder]) => ({ name, isFolder })));
        },
        readBytes: async (path) => strToU8((await file(path)).text),
        readText: async (path) => (await file(path)).text,
        changedAt: async (path) => (await file(path)).changedAt,
    };
}

/** Keeps what it gets as text, like PPTB does. */
function createFakeLocalStore(texts = new Map<string, string>()): LocalStore {
    return {
        get: (key) => Promise.resolve(JSON.parse(texts.get(key) ?? "null") as unknown),
        set: (key, value) => Promise.resolve(void texts.set(key, JSON.stringify(value))),
    };
}

/** Everything the window needs. */
export function createFakeHost(world: FakeWorld = demoWorld()) {
    const listeners = new Set<() => void>();
    return {
        client: createClient(world),
        actions: createActions(world),
        ...createFakeLocal(world, (request) => answer(world, request)),
        files: createFiles(world),
        localStore: createFakeLocalStore(),
        copyText: (text: string) => navigator.clipboard.writeText(text),
        openPage: (url: string) => Promise.resolve(void window.open(url, "_blank", "noopener")),
        loadEnvironment: () => Promise.resolve(world.environment),
        onConnectionChange(listener: () => void) {
            listeners.add(listener);
            return () => void listeners.delete(listener);
        },
        /** The user gives the window another connection. */
        connect(environment: Environment) {
            world.environment = environment;
            for (const listener of listeners) listener();
        },
    };
}
