/** Everything a run needs: the environment with the helper, and the build of a project. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { describeBuild, findBuild, findProjects, type KnownBuild, type Project } from "../core/build";
import { loadCustomApis, type CustomApi } from "../core/customApis";
import { installHelper, loadHelperState, removeHelper, type HelperState } from "../core/helper";
import type { DataverseActions, DataverseClient, Environment, LocalStore, ProjectFiles } from "../core/ports";
import { failureOf, loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS, RUN_LIMIT_MS } from "./within";

export interface WorkspaceHost {
    client: DataverseClient;
    actions: DataverseActions;
    files: ProjectFiles;
    localStore: LocalStore;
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
    apis: Loadable<CustomApi[]>;
    /** Looks at the environment anew. */
    open: () => Promise<void>;
    checkHelper: () => Promise<void>;
    install: () => Promise<void>;
    uninstall: () => Promise<void>;
    chooseFolder: () => Promise<void>;
    selectProject: (project: Project | null) => Promise<void>;
    /** Takes over what has been built since. Rejects when there is nothing to run now, and the build from before stays in view. */
    refresh: () => Promise<KnownBuild>;
    loadApis: () => Promise<void>;
}

const FOLDER = "folder";
const DEV = "dev";

export function createWorkspaceStore({ client, actions, files, localStore, loadEnvironment }: WorkspaceHost): StoreApi<WorkspaceState> {
    return createStore<WorkspaceState>((set, get) => {
        /** Of the helper. What is there afterwards is up to the environment to say. */
        const change = async (work: Promise<void>) => {
            set({ installing: { status: "loading" } });
            const installing = await loaded(RUN_LIMIT_MS, work);
            set({ installing });
            if (installing.status === "ready") await get().checkHelper();
        };
        /** The newest build, which the store then knows. */
        const readBuild = async (project: Project): Promise<KnownBuild> => {
            const { build } = get();
            const newest = await findBuild(files, project);
            const known = build.status === "ready" ? build.value : null;
            // A file it lacks may be there by now.
            if (known?.dll === newest.dll && known.builtAt === newest.builtAt && !known.missing.length) return known;
            const value = await describeBuild(files, actions, newest);
            if (get().project === project) set({ build: { status: "ready", value } });
            return value;
        };
        return {
            place: { status: "idle" },
            helper: { status: "idle" },
            installing: { status: "idle" },
            projects: { status: "idle" },
            project: null,
            build: { status: "idle" },
            apis: { status: "idle" },
            async open() {
                set({ place: { status: "loading" } });
                const environment = await loaded(QUERY_LIMIT_MS, loadEnvironment());
                if (environment.status !== "ready") return set({ place: environment as Extract<Loadable<never>, { status: "failed" }> });
                const isAllowed = environment.value?.stage.toLowerCase() === DEV;
                set({ place: { status: "ready", value: { environment: environment.value, isAllowed } } });
                if (isAllowed) await get().checkHelper();
            },
            async checkHelper() {
                set({ helper: { status: "loading" } });
                set({ helper: await loaded(QUERY_LIMIT_MS, loadHelperState(client)) });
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
                    set({ projects: { status: "loading" }, project: null, build: { status: "idle" }, apis: { status: "idle" } });
                    const projects = await findProjects(files, folder);
                    set({ projects: { status: "ready", value: projects } });
                    const [only, ...others] = projects;
                    if (only && !others.length) await get().selectProject(only);
                } catch (error) {
                    set({ projects: failureOf(error) });
                }
            },
            async selectProject(project) {
                set({ project, build: { status: project ? "loading" : "idle" }, apis: { status: "idle" } });
                if (!project) return;
                const build = await loaded(QUERY_LIMIT_MS, readBuild(project));
                if (get().project !== project) return;
                set({ build });
                await get().loadApis();
            },
            async refresh() {
                const { project, build } = get();
                if (!project) throw new Error("No project is open.");
                const newest = await readBuild(project);
                // With a new build often comes a new Custom API.
                if (build.status !== "ready" || newest !== build.value) void get().loadApis();
                return newest;
            },
            async loadApis() {
                const { build, project, apis: before } = get();
                if (build.status !== "ready") return;
                // The known ones stay in view until the new ones are there.
                if (before.status !== "ready") set({ apis: { status: "loading" } });
                const apis = await loaded(QUERY_LIMIT_MS, loadCustomApis(client, build.value.assembly));
                if (get().project === project) set({ apis });
            },
        };
    });
}
