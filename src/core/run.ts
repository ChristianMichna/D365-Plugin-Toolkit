/** Runs a class of the build in the environment, and reads the code it has run. */
import { join, readBuild, sourcesOf, type KnownBuild } from "./build";
import { isChangeStep, isForEveryTable, prepareChange } from "./change";
import type { RealCall } from "./capture";
import { codeOnly } from "./code";
import { loadCustomApis, type CustomApi } from "./customApis";
import { packRequest, sendToHelper, type HelperStep, type Input } from "./helper";
import { prepareInputs, type Prepared, type TypedInput } from "./inputs";
import type { DataverseActions, DataverseClient, FileReader } from "./ports";
import { readRecording, type RawRecording, type Recording } from "./recording";
import { loadSteps, STAGES, type PluginStep } from "./steps";
import { unpack } from "./wire";

/** What can be run: a class of the build, with the Custom API or the step that calls it, if there is one. */
export interface Target {
    className: string;
    api: CustomApi | null;
    step: PluginStep | null;
}

/** A class can stand behind several Custom APIs and steps. */
export const idOf = ({ className, api, step }: Target): string => api?.name ?? step?.id ?? className;

export const nameOf = ({ className }: Pick<Target, "className">): string => className.slice(className.lastIndexOf(".") + 1);

/** What calls the classes of an assembly. */
export interface Callers {
    apis: CustomApi[];
    steps: PluginStep[];
}

export async function loadCallers(client: DataverseClient, assembly: string): Promise<Callers> {
    const [apis, steps] = await Promise.all([loadCustomApis(client, assembly), loadSteps(client, assembly)]);
    return { apis, steps };
}

export function targetsOf({ classes }: KnownBuild, { apis, steps }: Callers = { apis: [], steps: [] }): Target[] {
    const called = [
        ...apis.map((api): Target => ({ className: api.className, api, step: null })),
        ...steps.map((step): Target => ({ className: step.className, api: null, step })),
    ].filter(({ className }) => classes.includes(className));
    const others = classes.filter((name) => !called.some(({ className }) => className === name));
    return [...called, ...others.map((className): Target => ({ className, api: null, step: null }))];
}

/** @param record The id of the one that changes, for a step. */
export const prepare = ({ api, step }: Target, inputs: TypedInput[], record: string | null): Prepared =>
    isChangeStep(step)
        ? prepareChange(step, record, inputs)
        : step && isForEveryTable(step)
          ? { inputs: [], problems: { table: "trigger" } }
          : prepareInputs(inputs, api?.fields);

const forHelper = ({ id, name, message, table, stage, isAsync, configuration, userId, images }: PluginStep): HelperStep => ({
    id,
    name,
    message,
    table,
    stage: STAGES[stage],
    mode: isAsync ? 1 : 0,
    configuration,
    userId,
    images,
});

interface Order {
    build: KnownBuild;
    target: Target;
    inputs: Input[];
    keep: boolean;
    call?: RealCall | null;
}

/** What the helper needs for a run, packed. */
export async function requestFor(files: FileReader, { build, target: { className, api, step }, inputs, keep, call }: Order): Promise<string> {
    const message = step?.message ?? api?.name ?? nameOf({ className });
    const how = { className, message, inputs, step: step && forHelper(step), call: call?.recorded ?? null, keep };
    return packRequest({ do: "run", ...(await readBuild(files, build)), ...how });
}

export async function runTarget(files: FileReader, actions: DataverseActions, order: Order): Promise<Recording> {
    const answer = await sendToHelper(actions, await requestFor(files, order));
    return readRecording(unpack(answer) as RawRecording);
}

export interface Source {
    lines: string[];
    /** Written after the build, so that a line may stand elsewhere now. */
    isNewer: boolean;
}

/** The names of those that were written after the build. */
export const newerFiles = (sources: Record<string, Source>): string[] =>
    Object.entries(sources).flatMap(([path, { isNewer }]) => (isNewer ? [path.replace(/.*[\\/]/, "")] : []));

const readSource = async (files: FileReader, path: string, builtAt: number): Promise<Source> => {
    const [text, changedAt] = await Promise.all([files.readText(path), files.changedAt(path)]);
    return { lines: text.split(/\r?\n/), isNewer: changedAt > builtAt };
};

/** The file a class of a build stands in, before anything has run. Null when it is nowhere in the project. */
export async function findCode(files: FileReader, { root, builtAt }: KnownBuild, className: string): Promise<{ file: string; source: Source } | null> {
    // One inside of another is named `Outer+Inner`.
    const name = className.split(/[.+]/).at(-1) ?? className;
    const namespace = className.slice(0, Math.max(className.lastIndexOf("."), 0));
    const isNamedLike = ({ name: file }: { name: string }) => file.toLowerCase().startsWith(name.toLowerCase());
    // Most stand in a file of their name, so that one comes first.
    const paths = (await sourcesOf(files, root)).sort((a, b) => Number(isNamedLike(b)) - Number(isNamedLike(a)));
    let found: { file: string; source: Source } | null = null;
    for (const { folder, name: file } of paths) {
        const path = join(folder, file);
        const source = await readSource(files, path, builtAt).catch(() => null);
        if (!source) continue;
        const code = codeOnly(source.lines).join("\n");
        if (!new RegExp(`\\bclass\\s+${name}\\b`).test(code)) continue;
        if (!namespace || new RegExp(`\\bnamespace\\s+${namespace.replaceAll(".", "\\.")}\\s*[;{]`).test(code)) return { file: path, source };
        found ??= { file: path, source };
    }
    return found;
}

/** The files a run went through. One the tool cannot read is missing: it lies outside the folder, or on the computer that has built it. */
export async function readSources(files: FileReader, { steps }: Recording, builtAt: number): Promise<Record<string, Source>> {
    const paths = [...new Set(steps.map(({ file }) => file))];
    const read = async (path: string): Promise<Array<[string, Source]>> => {
        return [[path, await readSource(files, path, builtAt)]];
    };
    return Object.fromEntries((await Promise.all(paths.map((path) => read(path).catch(() => [])))).flat());
}
