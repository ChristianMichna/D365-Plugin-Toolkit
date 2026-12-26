/** Runs a class of the build in the environment, and reads the code it has run. */
import { readFile, type KnownBuild } from "./build";
import type { CustomApi } from "./customApis";
import { askHelper, type Input } from "./helper";
import type { DataverseActions, ProjectFiles } from "./ports";
import { readRecording, type RawRecording, type Recording } from "./recording";

/** What can be run: a class of the build, with the Custom API that calls it, if there is one. */
export interface Target {
    className: string;
    api: CustomApi | null;
}

/** A class can stand behind several Custom APIs. */
export const idOf = ({ className, api }: Target): string => api?.name ?? className;

export const nameOf = ({ className }: Pick<Target, "className">): string => className.slice(className.lastIndexOf(".") + 1);

export function targetsOf({ classes }: KnownBuild, apis: CustomApi[]): Target[] {
    const called = apis.filter(({ className }) => classes.includes(className)).map((api): Target => ({ className: api.className, api }));
    const others = classes.filter((className) => !apis.some((api) => api.className === className)).map((className): Target => ({ className, api: null }));
    return [...called, ...others];
}

export async function runTarget(
    files: ProjectFiles,
    actions: DataverseActions,
    build: KnownBuild,
    { className, api }: Target,
    inputs: Input[],
    keep: boolean,
): Promise<Recording> {
    const [assembly, symbols, ...dependencies] = await Promise.all([
        readFile(files, build.dll),
        build.pdb ? readFile(files, build.pdb) : null,
        ...build.dependencies.map((path) => readFile(files, path)),
    ]);
    const message = api?.name ?? nameOf({ className });
    const answer = await askHelper(actions, { do: "run", assembly, symbols, dependencies, className, message, inputs, keep });
    return readRecording(answer as RawRecording);
}

export interface Source {
    lines: string[];
    /** Written after the build, so that a line may stand elsewhere now. */
    isNewer: boolean;
}

/** The files a run went through. One the tool cannot read is missing: it lies outside the folder, or on the computer that has built it. */
export async function readSources(files: ProjectFiles, { steps }: Recording, builtAt: number): Promise<Record<string, Source>> {
    const paths = [...new Set(steps.map(({ file }) => file))];
    const read = async (path: string): Promise<Array<[string, Source]>> => {
        const [text, changedAt] = await Promise.all([files.readText(path), files.changedAt(path)]);
        return [[path, { lines: text.split(/\r?\n/), isNewer: changedAt > builtAt }]];
    };
    return Object.fromEntries((await Promise.all(paths.map((path) => read(path).catch(() => [])))).flat());
}
