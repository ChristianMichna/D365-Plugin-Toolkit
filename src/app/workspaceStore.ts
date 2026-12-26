/** Everything a run needs: the environment with the helper, and the build of a project. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { describeBuild, findBuild, findProjects, type KnownBuild, type Project } from "../core/build";
import { loadCustomApis, type CustomApi } from "../core/customApis";
import { installHelper, loadHelperState, type HelperState } from "../core/helper";
import type { DataverseActions, DataverseClient, Environment, LocalStore, ProjectFiles } from "../core/ports";
import { failureOf, loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS, RUN_LIMIT_MS } from "./within";

export interface WorkspaceHost {
    client: DataverseClient;
    actions: DataverseActions;
    files: ProjectFiles;
    localStore: LocalStore;
    loadEnvironment: () => Promise<Environment | null>;
}

/** The environment as the tool sees it. Only one the user calls "Dev" in PPTB may be used. */
export interface Place {
    environment: Environment | null;
    isAllowed: boolean;
}

export interface WorkspaceState {
    place: Loadable<Place>;
    helper: Loadable<HelperState>;
    installing: Loadable<void>;
    projects: Loadable<Project[]>;
    project: Project | null;
    build: Loadable<KnownBuild>;
    apis: Loadable<CustomApi[]>;
    /** Looks at the environment anew. */
    open: () => Promise<void>;
    checkHelper: () => Promise<void>;
    install: () => Promise<void>;
    chooseFolder: () => Promise<void>;
    selectProject: (project: Project | null) => Promise<void>;
    /** Takes over what has been built since, and says what is there now. */
    refresh: () => Promise<KnownBuild | null>;
    loadApis: () => Promise<void>;
}

const FOLDER = "folder";
const DEV = "dev";

export function createWorkspaceStore({ client, actions, files, localStore, loadEnvironment }: WorkspaceHost): StoreApi<WorkspaceState> {
    return createStore<WorkspaceState>((set, get) => ({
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
        async install() {
            set({ installing: { status: "loading" } });
            const installing = await loaded(RUN_LIMIT_MS, installHelper(actions));
            set({ installing });
            if (installing.status === "ready") await get().checkHelper();
        },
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
            set({ project, build: { status: "idle" }, apis: { status: "idle" } });
            if (project && (await get().refresh())) await get().loadApis();
        },
        async refresh() {
            const { project, build } = get();
            if (!project) return null;
            const known = build.status === "ready" ? build.value : null;
            if (!known) set({ build: { status: "loading" } });
            const work = async (): Promise<KnownBuild> => {
                const newest = await findBuild(files, project);
                return known?.dll === newest.dll && known.builtAt === newest.builtAt ? known : describeBuild(files, actions, newest);
            };
            const now = await loaded(QUERY_LIMIT_MS, work());
            if (get().project !== project) return null;
            set({ build: now });
            return now.status === "ready" ? now.value : null;
        },
        async loadApis() {
            const { build } = get();
            if (build.status !== "ready") return;
            set({ apis: { status: "loading" } });
            const apis = await loaded(QUERY_LIMIT_MS, loadCustomApis(client, build.value.assembly));
            set({ apis });
        },
    }));
}
