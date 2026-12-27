/** Finds what the user has built last, and what is in it. */
import { ProblemError } from "./errors";
import { askHelper } from "./helper";
import type { DataverseActions, FileReader } from "./ports";
import { toBase64 } from "./wire";

export interface Project {
    /** The name of its DLL without the ending. */
    name: string;
    folder: string;
}

export interface Build {
    name: string;
    /** The folder of its project. */
    root: string;
    folder: string;
    dll: string;
    /** Null when the build has none next to it. */
    pdb: string | null;
    builtAt: number;
}

/** A build with what the helper has said about it. */
export interface KnownBuild extends Build {
    /** Its name in Dataverse. */
    assembly: string;
    version: string;
    /** The plug-in classes. */
    classes: string[];
    /** The files of the build it needs. */
    dependencies: string[];
    /** What it needs and neither the build nor the sandbox has. */
    missing: string[];
}

export const join = (folder: string, name: string) => `${folder}${folder.includes("\\") ? "\\" : "/"}${name}`;

const NO_SOURCES = new Set(["bin", "obj", "node_modules", "packages", "testresults"]);

interface Found {
    folder: string;
    name: string;
}

async function filesBelow(
    files: FileReader,
    folder: string,
    depth: number,
    isWanted: (name: string) => boolean,
    enters: (name: string) => boolean,
): Promise<Found[]> {
    const entries = await files.list(folder);
    const here = entries.filter(({ name, isFolder }) => !isFolder && isWanted(name)).map(({ name }) => ({ folder, name }));
    if (depth === 0) return here;
    // One folder nobody may read does not hide the others.
    const below = entries.filter(({ name, isFolder }) => isFolder && enters(name));
    return [
        ...here,
        ...(await Promise.all(below.map(({ name }) => filesBelow(files, join(folder, name), depth - 1, isWanted, enters).catch(() => [])))).flat(),
    ];
}

const SDK = /Microsoft\.CrmSdk|Microsoft\.Xrm\.Sdk|Microsoft\.PowerApps\.MSBuild\.Plugin/i;
const TESTS = /Microsoft\.NET\.Test\.Sdk|MSTest|xunit|nunit/i;

/** The plug-in projects below a folder. When none looks like one, all projects, so that the user can still choose. */
export async function findProjects(files: FileReader, root: string): Promise<Project[]> {
    const found = await filesBelow(
        files,
        root,
        5,
        (name) => name.toLowerCase().endsWith(".csproj"),
        (name) => !name.startsWith(".") && !NO_SOURCES.has(name.toLowerCase()),
    );
    const projects = await Promise.all(
        found.map(async ({ folder, name }) => {
            const text = await files.readText(join(folder, name));
            const own = /<AssemblyName>([^<$]+)<\/AssemblyName>/.exec(text)?.[1]?.trim();
            const references = [...text.matchAll(/<ProjectReference\s+Include="(?:[^"]*[\\/])?([^"\\/]+)"/gi)].map(([, file = ""]) => file.toLowerCase());
            return {
                name: own ?? name.replace(/\.csproj$/i, ""),
                folder,
                file: name.toLowerCase(),
                references,
                hasSdk: SDK.test(text),
                isTest: TESTS.test(text),
            };
        }),
    );
    // A project also has the SDK of the ones it refers to.
    const withSdk = new Set(projects.filter(({ hasSdk }) => hasSdk).map(({ file }) => file));
    for (let before = -1; before < withSdk.size;) {
        before = withSdk.size;
        for (const { file, references } of projects) if (references.some((each) => withSdk.has(each))) withSdk.add(file);
    }
    const plugins = projects.filter(({ file, isTest }) => withSdk.has(file) && !isTest);
    return (plugins.length ? plugins : projects).map(({ name, folder }) => ({ name, folder })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The newest DLL of a project, whatever its configuration. */
export async function findBuild(files: FileReader, project: Project): Promise<Build> {
    const bin = (await files.list(project.folder)).find(({ name, isFolder }) => isFolder && name.toLowerCase() === "bin");
    const dllName = `${project.name}.dll`.toLowerCase();
    const found = bin
        ? await filesBelow(
              files,
              join(project.folder, bin.name),
              4,
              (name) => name.toLowerCase() === dllName,
              (name) => name.toLowerCase() !== "ref",
          )
        : [];
    const dated = await Promise.all(found.map(async (dll) => ({ ...dll, builtAt: await files.changedAt(join(dll.folder, dll.name)) })));
    const newest = dated.sort((a, b) => b.builtAt - a.builtAt)[0];
    if (!newest) throw new ProblemError("noBuild", join(project.folder, "bin"));
    const pdb = (await files.list(newest.folder)).find(({ name }) => name.toLowerCase() === dllName.replace(/dll$/, "pdb"));
    return {
        name: project.name,
        root: project.folder,
        folder: newest.folder,
        dll: join(newest.folder, newest.name),
        pdb: pdb ? join(newest.folder, pdb.name) : null,
        builtAt: newest.builtAt,
    };
}

export const readFile = async (files: FileReader, path: string): Promise<string> => toBase64(await files.readBytes(path));

/** The files of a build the way the helper gets them. */
export async function readBuild(files: FileReader, build: KnownBuild) {
    const [assembly, symbols, ...dependencies] = await Promise.all([
        readFile(files, build.dll),
        build.pdb ? readFile(files, build.pdb) : null,
        ...build.dependencies.map((path) => readFile(files, path)),
    ]);
    return { assembly, symbols, dependencies };
}

interface Description {
    assembly: string;
    version: string;
    classes: string[];
    missing: string[];
}

/** The source files of a project. Those of another project inside its folder are not among them. */
export async function sourcesOf(files: FileReader, folder: string): Promise<Found[]> {
    const found = await filesBelow(
        files,
        folder,
        8,
        (name) => /\.cs(?:proj)?$/i.test(name),
        (name) => !name.startsWith(".") && !NO_SOURCES.has(name.toLowerCase()),
    );
    const isProject = ({ name }: Found) => name.toLowerCase().endsWith("proj");
    const others = found.filter((each) => isProject(each) && each.folder !== folder).map((each) => each.folder);
    return found.filter((each) => !isProject(each) && !others.some((other) => join(each.folder, "").startsWith(join(other, ""))));
}

const MOST_CHANGED = 5;

/** The first source files of a project that were changed after it was built. */
export async function changedSince(files: FileReader, { folder }: Project, builtAt: number): Promise<string[]> {
    const sources = await sourcesOf(files, folder);
    const isNewer = await Promise.all(sources.map(async (source) => (await files.changedAt(join(source.folder, source.name))) > builtAt));
    return sources
        .filter((_, index) => isNewer[index])
        .map(({ name }) => name)
        .slice(0, MOST_CHANGED);
}

/** Whether a file the build lacked has come since. */
export async function canBeCompleted(files: FileReader, { folder, missing }: KnownBuild): Promise<boolean> {
    if (!missing.length) return false;
    const beside = (await files.list(folder)).map(({ name }) => name.toLowerCase());
    return missing.some((each) => beside.includes(`${each}.dll`.toLowerCase()));
}

/** Asks the helper what is in a build. It names the files it lacks, and those are sent along until it has all there are. */
export async function describeBuild(files: FileReader, actions: DataverseActions, build: Build): Promise<KnownBuild> {
    const assembly = await readFile(files, build.dll);
    const beside = (await files.list(build.folder)).filter(({ isFolder }) => !isFolder).map(({ name }) => name);
    const dependencies: string[] = [];
    for (;;) {
        const sent = await Promise.all(dependencies.map((path) => readFile(files, path)));
        const { assembly: name, version, classes, missing } = (await askHelper(actions, { do: "describe", assembly, dependencies: sent })) as Description;
        const more = missing
            .flatMap((each) => beside.filter((file) => file.toLowerCase() === `${each}.dll`.toLowerCase()))
            .map((file) => join(build.folder, file));
        const isKnown = more.every((path) => dependencies.includes(path));
        if (isKnown) return { ...build, assembly: name, version, classes, dependencies, missing };
        dependencies.push(...more.filter((path) => !dependencies.includes(path)));
    }
}
