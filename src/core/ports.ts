/** Ports: the only doors from the core to the outside. The core never touches a host API (PPTB, fetch, DOM). */

/** Reads from the Web API. `getJson` takes an address relative to `/api/data/v9.x/` and rejects with the error of Dataverse. */
export interface DataverseClient {
    getJson(relativeUrl: string): Promise<unknown>;
}

/** What changes something in Dataverse. `execute` calls an action of the Web API by its name. Rejects with the error of Dataverse, whose text may stand anywhere in the message. */
export interface DataverseActions {
    execute: (name: string, parameters: Record<string, unknown>) => Promise<unknown>;
    /** Changes the columns of a row. */
    update: (table: string, id: string, columns: Record<string, unknown>) => Promise<unknown>;
    /** Deletes a row for good. */
    remove: (table: string, id: string) => Promise<unknown>;
}

/** The files of a project. */
export interface FileReader {
    list(folder: string): Promise<Array<{ name: string; isFolder: boolean }>>;
    readBytes(path: string): Promise<Uint8Array>;
    readText(path: string): Promise<string>;
    /** When the file was last written, in ms since 1970. */
    changedAt(path: string): Promise<number>;
}

/** Those of the project the user has chosen. The host lets the tool read only inside that folder, and only while the window is open. */
export interface ProjectFiles extends FileReader {
    /** Null when the user chooses none. */
    chooseFolder(suggested: string | null): Promise<string | null>;
}

/** Small data on the user's computer that outlives the window. Never tokens, and of an environment only what the user saves on purpose. */
export interface LocalStore {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
}

/** Puts a text into the clipboard of the user. */
export type CopyText = (text: string) => Promise<void>;

/** Opens a page of the environment in the browser of the user, where they are signed in. */
export type OpenPage = (url: string) => Promise<void>;

export interface Environment {
    /** Another one for every connection and address. */
    id: string;
    /** Its URL. */
    address: string;
    name: string;
    /** What the user has called it in PPTB: "Dev", "Test", "UAT" or "Production". */
    stage: string;
}

/** The program that runs on the computer of the user (helper/Local). It gets what it needs from the window and opens no connection itself. */
export interface LocalProgram {
    /** Resolves once the user has allowed it and it runs. Rejects when it cannot run there. */
    ready: Promise<void>;
    request: (method: string, parameters: object) => Promise<unknown>;
    notify: (method: string, parameters: object) => Promise<void>;
    /** Resolves when it is gone, also while the user is still asked. Only then the next one can start. Can be called again when that failed. */
    stop: () => Promise<void>;
}

export type StartLocalProgram = (listeners: {
    /** The code calls Dataverse. Request and answer are those of the helper. */
    environment: (asked: { request: string }) => Promise<{ answer: string }>;
    /** It waits before a line. */
    stopped: (at: { recording: string; frames: number[] }) => void;
    exited: () => void;
}) => LocalProgram;
