/** The tool inside the Power Platform ToolBox. The host signs in and attaches the token; the tool never sees it. */
import { messageOf, ProblemError, type Problem } from "../../core/errors";
import type { DataverseActions, DataverseClient, Environment, LocalStore, ProjectFiles, StartLocalProgram } from "../../core/ports";

/** True when the tool runs inside PPTB. */
export const hasPptbHost = () => "dataverseAPI" in window && "toolboxAPI" in window;

/**
 * `queryData` takes an address relative to /api/data/v9.x/, which is what the core builds, and returns the answer as it is. PPTB asks for the names
 * behind ids itself. With a header of our own it would first ask the user, and refuse a run without a window.
 */
export const createPptbDataverseClient = (dataverse: Pick<DataverseAPI.API, "queryData">): DataverseClient => ({
    getJson: (relativeUrl) => dataverse.queryData(relativeUrl),
});

export const createPptbDataverseActions = (dataverse: Pick<DataverseAPI.API, "execute" | "update" | "delete">): DataverseActions => ({
    execute: (operationName, parameters) => dataverse.execute({ operationName, operationType: "action", parameters }),
    update: (table, id, columns) => dataverse.update(table, id, columns),
    remove: (table, id) => dataverse.delete(table, id),
});

/** PPTB lets the tool read below the folder the user has chosen, until the window closes. */
export const createPptbProjectFiles = (
    files: Pick<ToolBoxAPI.FileSystemAPI, "selectPath" | "readDirectory" | "readBinary" | "readText" | "stat">,
): ProjectFiles => ({
    chooseFolder: (suggested) => files.selectPath({ type: "folder", ...(suggested && { defaultPath: suggested }) }),
    list: async (folder) => (await files.readDirectory(folder)).map(({ name, type }) => ({ name, isFolder: type === "directory" })),
    readBytes: async (path) => new Uint8Array(await files.readBinary(path)),
    readText: (path) => files.readText(path),
    changedAt: async (path) => Date.parse((await files.stat(path)).mtime),
});

/** PPTB keeps the settings of each tool on the user's computer. */
export const createPptbLocalStore = (settings: Pick<ToolBoxAPI.SettingsAPI, "get" | "set">): LocalStore => ({
    get: (key) => settings.get(key) as Promise<unknown>,
    set: (key, value) => settings.set(key, value),
});

export async function pptbEnvironment(connections: Pick<ToolBoxAPI.ConnectionsAPI, "getActiveConnection">): Promise<Environment | null> {
    const connection = await connections.getActiveConnection();
    return connection && { id: `${connection.id} ${connection.url}`, address: connection.url, name: connection.name, stage: connection.environment };
}

export const onPptbConnectionChange =
    (events: Pick<ToolBoxAPI.EventsAPI, "on">) =>
    (listener: () => void): (() => void) => {
        let isWanted = true;
        events.on((_event, { event }) => {
            if (isWanted && event === "connection:updated") listener();
        });
        // `events.off` of PPTB 1.2.9 does not find the listener again.
        return () => (isWanted = false);
    };

/** What PPTB says when the program cannot start, where the user can do something about it. */
const START_PROBLEMS: Record<string, Problem> = {
    HOST_NOT_FOUND: "noRuntime",
    RUNTIME_NOT_FOUND: "noRuntime",
    APPROVAL_DENIED: "notApproved",
    CONSENT_REJECTED: "notApproved",
    DOWNLOAD_FAILED: "noDownload",
    PACKAGE_NOT_FOUND: "noDownload",
};

/** PPTB gets the program from nuget.org, asks the user before it starts the first time, and ends it with the window. See `workers` in pptb.config.json. */
export const createPptbLocalStart =
    (workers: Pick<ToolBoxAPI.WorkersAPI, "connect">): StartLocalProgram =>
    async ({ environment, stopped, exited }) => {
        let session: ToolBoxAPI.WorkerSession | undefined;
        try {
            session = await workers.connect("local", {
                requests: { environment: (asked) => environment(asked as Parameters<typeof environment>[0]) },
                notifications: { stopped: (at) => stopped(at as Parameters<typeof stopped>[0]) },
                onExit: exited,
            });
            await session.ready;
            return session;
        } catch (error) {
            void session?.stop().catch(() => {});
            const problem = START_PROBLEMS[(error as { code?: string }).code ?? ""];
            throw problem ? new ProblemError(problem, messageOf(error)) : error;
        }
    };
