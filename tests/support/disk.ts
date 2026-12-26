import { readdir, readFile, stat } from "node:fs/promises";
import type { ProjectFiles } from "../../src/core/ports";

/** The files of this computer, the way PPTB shows them to the tool. */
export const createDisk = (): ProjectFiles => ({
    chooseFolder: () => Promise.resolve(null),
    list: async (folder) => (await readdir(folder, { withFileTypes: true })).map((entry) => ({ name: entry.name, isFolder: entry.isDirectory() })),
    readBytes: async (path) => new Uint8Array(await readFile(path)),
    readText: (path) => readFile(path, "utf8"),
    changedAt: async (path) => (await stat(path)).mtimeMs,
});
