/**
 * What an AI can call. Every run it starts is a trial: nothing here installs the helper or keeps what a run writes, only the user
 * does that in the window.
 */
import { changedSince, describeBuild, findBuild, findProjects, type KnownBuild, type Project } from "../build";
import { isDev } from "../environment";
import { messageOf, ProblemError } from "../errors";
import { loadHelperState } from "../helper";
import { checkNames } from "../names";
import { IMAGE_TYPES, type PluginStep } from "../steps";
import type { DataverseActions, DataverseClient, Environment, FileReader } from "../ports";
import { idOf, loadCallers, nameOf, readSources, runTarget, targetsOf, type Target } from "../run";
import { checkKeys, readInputs } from "./readInputs";
import { readChange, readTrigger, warningsOfStep } from "./readTrigger";
import { callOf, comparisonOf, MOST_STEPS, namesReport, stepsOf, summaryOf, type AgentRun } from "./report";

export type AgentAnswer = { status: "success"; result: unknown } | { status: "error"; error: string };

export interface AgentHost {
    client: DataverseClient;
    actions: DataverseActions;
    /** The files below a folder, and none beside it. */
    openFolder: (folder: string) => FileReader;
    loadEnvironment: () => Promise<Environment | null>;
}

type Input = Record<string, unknown>;

/** A recording takes some MB at most. */
const MOST_RUNS = 20;
const USUAL_STEPS = 20;
const KEYS = ["action", "folder", "project", "target", "inputs", "trigger", "record", "changes", "run", "step", "count", "call", "before"];

function textIn(input: Input, name: string): string | null {
    const value = input[name] ?? null;
    if (value !== null && typeof value !== "string") throw new Error(`${name} must be a text.`);
    return value?.trim() || null;
}

function numberIn(input: Input, name: string): number | null {
    const value = input[name] ?? null;
    if (value !== null && !(Number.isInteger(value) && (value as number) >= 0)) throw new Error(`${name} must be a whole number from 0.`);
    return value as number | null;
}

/** Only a Dev environment with the helper of this version can run anything. */
async function checkEnvironment({ client, loadEnvironment }: AgentHost): Promise<Environment> {
    const environment = await loadEnvironment();
    if (!environment) throw new Error("PPTB has no connection for this call. Name one in __pptb.connectionNames.");
    if (!isDev(environment)) throw new Error(`PPTB calls "${environment.name}" a ${environment.stage} environment. This tool only runs in Dev environments.`);
    const helper = await loadHelperState(client);
    if (helper.kind === "ready") return environment;
    const reason = helper.kind === "missing" ? "has no helper yet" : `has version ${helper.version} of the helper, which does not fit`;
    throw new Error(
        `"${environment.name}" ${reason}. Ask the user to open the D365 Plugin Toolkit in PPTB and to ${helper.kind === "newer" ? "update the tool" : "install the helper"} there.`,
    );
}

interface Opened {
    environment: string;
    folder: string;
    files: FileReader;
    project: Project;
    build: KnownBuild;
    /** Source files that are newer than the build. */
    changed: string[];
}

function pickProject(projects: Project[], wanted: string | null): Project {
    const found = wanted ? projects.filter(({ name }) => name.toLowerCase() === wanted.toLowerCase()) : projects;
    const [project] = found;
    if (project && found.length === 1) return project;
    if (!projects.length) throw new Error("There is no C# project (.csproj) in this folder.");
    throw new Error(`Name one project in project: ${projects.map(({ name }) => name).join(", ")}. Or name its own folder in folder.`);
}

async function open(host: AgentHost, input: Input): Promise<Opened> {
    const folder = textIn(input, "folder");
    if (!folder) throw new Error("folder is missing: the absolute path of the folder with the solution or the project.");
    const environment = await checkEnvironment(host);
    const files = host.openFolder(folder);
    const project = pickProject(await findProjects(files, folder), textIn(input, "project"));
    const build = await describeBuild(files, host.actions, await findBuild(files, project));
    const changed = await changedSince(files, project, build.builtAt);
    return { environment: environment.name, folder, files, project, build, changed };
}

const loadTargets = async ({ client }: AgentHost, build: KnownBuild): Promise<Target[]> => targetsOf(build, await loadCallers(client, build.assembly));

/** What to know before trusting an answer. */
function warningsOf({ missing, pdb }: KnownBuild, changed: string[]): string[] {
    return [
        ...(changed.length ? [`The code was changed after this build (${changed.join(", ")}). Build the project, then call again.`] : []),
        ...(missing.length ? [`The build needs files that are not next to it: ${missing.join(", ")}. Code that uses them will fail.`] : []),
        ...(pdb ? [] : ["The build has no PDB, so that no lines are recorded."]),
    ];
}

/** The name of a step says more than its id, as long as no other one has it. */
const labelOf = (target: Target, targets: Target[]): string =>
    target.step && targets.filter(({ step }) => step?.name === target.step?.name).length === 1 ? target.step.name : idOf(target);

const describeStep = ({ message, table, stage, isAsync, filter, images, isActive }: PluginStep) => ({
    message,
    ...(table && { table }),
    stage,
    ...(isAsync && { async: true }),
    ...(filter.length && { onlyFor: filter }),
    ...(images.length && { images: images.map(({ alias, type, columns }) => ({ alias, type: IMAGE_TYPES[type], ...(columns && { columns }) })) }),
    ...(!isActive && { isOff: true }),
});

async function list(host: AgentHost, input: Input) {
    const { environment, project, build, changed } = await open(host, input);
    const targets = await loadTargets(host, build);
    const warnings = warningsOf(build, changed);
    return {
        environment,
        project: project.name,
        build: { dll: build.dll, builtAt: new Date(build.builtAt).toISOString(), version: build.version },
        ...(warnings.length && { warnings }),
        targets: targets.map((target) => {
            const { className, api, step } = target;
            const named = { target: labelOf(target, targets), class: className };
            if (step) return { ...named, step: describeStep(step) };
            const inputs = api?.fields.map(({ name, type, table, isOptional }) => ({ name, type, ...(table && { table }), required: !isOptional }));
            return { ...named, inputs: inputs ?? null };
        }),
    };
}

/** Finds in the code what the environment does not have, before anything runs. */
async function check(host: AgentHost, input: Input) {
    const { environment, folder, files, project, build, changed } = await open(host, input);
    const warnings = warningsOf(build, changed);
    const names = await checkNames(files, host.actions, host.client, build);
    return { environment, project: project.name, ...(warnings.length && { warnings }), ...namesReport(names, folder) };
}

function pickTarget(targets: Target[], wanted: string | null): Target {
    const byId = targets.filter((target) => idOf(target) === wanted || target.step?.name === wanted);
    const found = byId.length ? byId : targets.filter((target) => wanted === target.className || wanted === nameOf(target));
    const [target] = found;
    if (target && found.length === 1) return target;
    const names = (found.length ? found : targets).map((each) => labelOf(each, targets)).join(", ");
    throw new Error(`Name one of these in target: ${names || "none, the build has no plug-in class"}.`);
}

/** What to run. A step the AI describes itself takes the place of what the environment knows of the class. */
async function targetIn(host: AgentHost, { build }: Opened, input: Input): Promise<Target> {
    const wanted = textIn(input, "target");
    if ((input.trigger ?? null) === null) return pickTarget(await loadTargets(host, build), wanted);
    const { className } = pickTarget(targetsOf(build), wanted);
    return { className, api: null, step: await readTrigger(host.client, input.trigger, className) };
}

function inputsFor({ client }: AgentHost, { api, step }: Target, input: Input) {
    if (step) return readChange(client, step, input);
    if ((input.record ?? input.changes ?? null) !== null) throw new Error("record and changes are for steps. This target takes inputs.");
    return readInputs(input.inputs, api?.fields ?? null);
}

function explain(error: unknown): string {
    if (error instanceof ProblemError && error.problem === "noTable") return `The environment has no table "${error.message}".`;
    const isUnbuilt = error instanceof ProblemError && error.problem === "noBuild";
    return isUnbuilt ? `The project has no build yet. Build it, then call again. The tool looked in ${error.message}.` : messageOf(error);
}

/** Every kind of call, with the runs the AI can still read. They are gone when PPTB closes. */
export function createAgentTool() {
    const runs: AgentRun[] = [];
    let last = 0;

    async function run(host: AgentHost, input: Input) {
        const opened = await open(host, input);
        const { environment, folder, files, project, build, changed } = opened;
        const target = await targetIn(host, opened, input);
        const inputs = await inputsFor(host, target, input);
        const recording = await runTarget(files, host.actions, build, target, inputs, false);
        const sources = await readSources(files, recording, build.builtAt);
        // The code of a run can also come from beside the project, or change while it runs.
        const newer = Object.entries(sources).flatMap(([path, { isNewer }]) => (isNewer ? [path.replace(/.*[\\/]/, "")] : []));
        const unread = [...new Set(recording.steps.map(({ file }) => file))].filter((path) => !sources[path]);
        const warnings = [
            ...warningsOf(build, [...new Set([...changed, ...newer])]),
            ...(target.step ? warningsOfStep(target.step, inputs) : []),
            ...(unread.length
                ? [
                      `The tool could not read ${unread.join(", ")}, so it shows no code of it and cannot tell whether the build is older. Name a folder that holds it.`,
                  ]
                : []),
            ...(recording.valuesUntil === null
                ? []
                : [`The variables were only recorded up to step ${recording.valuesUntil}, because reading them took too long.`]),
            ...(recording.skipped ? [`${recording.skipped} entries in the middle of this long run were left out, such as lines and values.`] : []),
        ];
        const done: AgentRun = {
            id: ++last,
            environment,
            target: `${idOf(target)} ${target.className}`,
            // A step can be described or registered in another way the next time.
            inputs: JSON.stringify(target.step ? { step: { ...describeStep(target.step), configuration: target.step.configuration }, inputs } : inputs),
            root: project.folder,
            builtAt: build.builtAt,
            recording,
            sources,
            warnings,
            folder,
        };
        runs.push(done);
        runs.splice(0, runs.length - MOST_RUNS);
        return summaryOf(done);
    }

    /** A run by its number, or the last one. */
    function runIn(input: Input, name: "run" | "before", other = runs.at(-1)): AgentRun {
        const id = numberIn(input, name);
        const wanted = id === null ? other : runs.find((each) => each.id === id);
        if (!wanted) throw new Error(runs.length ? `These runs can be read: ${runs.map((each) => each.id).join(", ")}.` : "There is no run yet.");
        return wanted;
    }

    /** Two runs of the same target. Without a number the last one, and the one before it that got the same inputs. */
    function compare(_host: AgentHost, input: Input) {
        const after = runIn(input, "run");
        const earlier = runs.filter((each) => each.id < after.id && each.target === after.target);
        const other = earlier.findLast(({ inputs }) => inputs === after.inputs) ?? earlier.at(-1);
        if (!other && numberIn(input, "before") === null) throw new Error(`There is no earlier run of the same target as run ${after.id}. Name one in before.`);
        const before = runIn(input, "before", other);
        if (before === after) throw new Error("before and run are the same run.");
        if (before.target !== after.target) throw new Error(`Run ${before.id} is one of ${before.target}, and run ${after.id} one of ${after.target}.`);
        return Promise.resolve(comparisonOf(before, after));
    }

    function recording(_host: AgentHost, input: Input) {
        const wanted = runIn(input, "run");
        const call = numberIn(input, "call");
        if (call !== null) return Promise.resolve(callOf(wanted, call));
        const count = Math.min(numberIn(input, "count") ?? USUAL_STEPS, MOST_STEPS);
        return Promise.resolve(stepsOf(wanted, numberIn(input, "step"), Math.max(count, 1)));
    }

    const actions: Record<string, (host: AgentHost, input: Input) => Promise<unknown>> = { list, check, run, recording, compare };

    /** The name of the wanted action, or null when there is no such thing. */
    const actionIn = (input: unknown): string | null => {
        const action = typeof input === "object" && input !== null && "action" in input ? input.action : null;
        return typeof action === "string" && Object.hasOwn(actions, action) ? action : null;
    };
    return {
        actionIn,
        /** @param connect Throws when there is no connection. */
        async call(input: unknown, connect: () => AgentHost): Promise<AgentAnswer> {
            try {
                const action = actions[actionIn(input) ?? ""];
                if (!action) throw new Error(`action must be one of ${Object.keys(actions).join(", ")}.`);
                // Its own additions PPTB marks with two underscores.
                const given = Object.fromEntries(Object.entries(input as Input).filter(([key]) => !key.startsWith("__")));
                if (given.keep) throw new Error("Only the user can start a run that keeps its data, in the window of the tool.");
                checkKeys(given, KEYS, "A call");
                return { status: "success", result: await action(connect(), given) };
            } catch (error) {
                return { status: "error", error: explain(error) };
            }
        },
    };
}
