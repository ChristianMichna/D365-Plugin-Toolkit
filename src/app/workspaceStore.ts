/** Everything a run needs: the environment with the helper, and the build of a project. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { changedSince, describeBuild, findBuild, findProjects, canBeCompleted, type KnownBuild, type Project } from "../core/build";
import { isDev } from "../core/environment";
import { installHelper, loadHelperState, removeHelper, type HelperState } from "../core/helper";
import type { CopyText, DataverseActions, DataverseClient, Environment, LocalStore, OpenPage, ProjectFiles, StartLocalProgram } from "../core/ports";
import { loadCallers, type Callers } from "../core/run";
import { failureOf, loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS, RUN_LIMIT_MS } from "./within";

export interface WorkspaceHost {
    client: DataverseClient;
    actions: DataverseActions;
    files: ProjectFiles;
    localStore: LocalStore;
    startLocal: StartLocalProgram;
    copyText: CopyText;
    openPage: OpenPage;
    loadEnvironment: () => Promise<Environment | null>;
    /** Calls the listener when the window may have another connection, until the function it returns is called. */
    onConnectionChange: (listener: () => void) => () => void;
}

/** The environment as the tool sees it. Only one the user calls "Dev" in PPTB may be used. */
interface Place {
    environment: Environment | null;
    isAllowed: boolean;
}

export interface WorkspaceState {
    place: Loadable<Place>;
    helper: Loadable<HelperState>;
    /** Of the helper, to or from the environment. */
    installing: Loadable<void>;
    projects: Loadable<Project[]>;
    project: Project | null;
    build: Loadable<KnownBuild>;
    callers: Loadable<Callers>;
    /** Source files of the project that are newer than the build. */
    changed: string[];
    /** Looks at the environment anew. */
    open: () => Promise<void>;
    checkHelper: () => Promise<void>;
    install: () => Promise<void>;
    uninstall: () => Promise<void>;
    chooseFolder: () => Promise<void>;
    selectProject: (project: Project | null) => Promise<void>;
    /** Takes over what has been built since. Rejects when there is nothing to run now, and the build from before stays in view. */
    refresh: () => Promise<KnownBuild>;
    checkSources: () => Promise<void>;
    /** @param inBackground The user has not asked for it, so that nothing moves until there is an answer. */
    findCallers: (inBackground?: boolean) => Promise<void>;
}

const FOLDER = "folder";

export function createWorkspaceStore({ client, actions, files, localStore, loadEnvironment }: WorkspaceHost): StoreApi<WorkspaceState> {
    /** How often the callers were asked for. Only the last answer counts. */
    let asked = 0;
    return createStore<WorkspaceState>((set, get) => {
        /** Of the helper. What is there afterwards is up to the environment to say, also after an error. */
        const change = async (work: Promise<void>) => {
            set({ installing: { status: "loading" } });
            const installing = await loaded(RUN_LIMIT_MS, work);
            set({ installing, helper: { status: "idle" } });
            await get().checkHelper();
        };
        /** The newest build, which the store then knows. */
        const readBuild = async (project: Project): Promise<KnownBuild> => {
            const { build } = get();
            const newest = await findBuild(files, project);
            const known = build.status === "ready" ? build.value : null;
            if (known?.dll === newest.dll && known.builtAt === newest.builtAt && !(await canBeCompleted(files, known))) return known;
            const value = await describeBuild(files, actions, newest);
            if (get().project !== project) return value;
            set({ build: { status: "ready", value }, changed: [] });
            void get().checkSources();
            // With a new build often comes a new Custom API or step.
            void get().findCallers(get().callers.status === "failed");
            return value;
        };
        return {
            place: { status: "idle" },
            helper: { status: "idle" },
            installing: { status: "idle" },
            projects: { status: "idle" },
            project: null,
            build: { status: "idle" },
            callers: { status: "idle" },
            changed: [],
            async open() {
                set({ place: { status: "loading" } });
                const environment = await loaded(QUERY_LIMIT_MS, loadEnvironment());
                if (environment.status !== "ready") return set({ place: environment as Extract<Loadable<never>, { status: "failed" }> });
                const isAllowed = environment.value !== null && isDev(environment.value);
                set({ place: { status: "ready", value: { environment: environment.value, isAllowed } } });
                if (isAllowed) await get().checkHelper();
            },
            async checkHelper() {
                const isKnown = get().helper.status === "ready";
                if (!isKnown) set({ helper: { status: "loading" } });
                const helper = await loaded(QUERY_LIMIT_MS, loadHelperState(client));
                // What is known stays until there is a better answer.
                if (!isKnown || helper.status === "ready") set({ helper });
            },
            install: () => change(installHelper(actions)),
            uninstall: () => change(removeHelper(client, actions)),
            async chooseFolder() {
                const before = await localStore.get(FOLDER).catch(() => null);
                try {
                    const folder = await files.chooseFolder(typeof before === "string" ? before : null);
                    if (!folder) return;
                    // Only a convenience for the next time.
                    void localStore.set(FOLDER, folder).catch(() => {});
                    set({ projects: { status: "loading" }, project: null, build: { status: "idle" }, callers: { status: "idle" } });
                    const projects = await findProjects(files, folder);
                    set({ projects: { status: "ready", value: projects } });
                    const [only, ...others] = projects;
                    if (only && !others.length) await get().selectProject(only);
                } catch (error) {
                    set({ projects: failureOf(error) });
                }
            },
            async selectProject(project) {
                set({ project, build: { status: project ? "loading" : "idle" }, callers: { status: "idle" } });
                if (!project) return;
                const build = await loaded(QUERY_LIMIT_MS, readBuild(project));
                // An answer that comes late can still make it ready, and an earlier try may have done so already.
                if (build.status === "failed" && get().project === project && get().build.status === "loading") set({ build });
            },
            async refresh() {
                const { project } = get();
                if (!project) throw new Error("No project is open.");
                return readBuild(project);
            },
            async checkSources() {
                const { build, project } = get();
                if (build.status !== "ready" || !project) return;
                const changed = await changedSince(files, project, build.value.builtAt).catch(() => []);
                if (get().build === build) set({ changed });
            },
            async findCallers(inBackground = false) {
                const { build, project, callers: before } = get();
                if (build.status !== "ready") return;
                // The known ones stay in view until the new ones are there.
                if (before.status !== "ready" && !inBackground) set({ callers: { status: "loading" } });
                const turn = ++asked;
                const callers = await loaded(QUERY_LIMIT_MS, loadCallers(client, build.value.assembly));
                // Nor are they lost when the environment does not answer once.
                if (turn === asked && get().project === project && (before.status !== "ready" || callers.status === "ready")) set({ callers });
            },
        };
    });
}
