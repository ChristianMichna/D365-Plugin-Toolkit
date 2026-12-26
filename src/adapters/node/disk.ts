/** The files of this computer for a run without a window, where PPTB offers none. */
import { readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { FileReader } from "../../core/ports";

/** Reads only below one folder, like PPTB does for the window. */
export function createDisk(root: string): FileReader {
    if (!isAbsolute(root)) throw new Error(`${root} is not an absolute path.`);
    const inside = (path: string): string => {
        const way = relative(root, resolve(path));
        if (way.startsWith("..") || isAbsolute(way)) throw new Error(`${path} is not in ${root}.`);
        return path;
    };
    return {
        list: async (folder) => (await readdir(inside(folder), { withFileTypes: true })).map((entry) => ({ name: entry.name, isFolder: entry.isDirectory() })),
        readBytes: async (path) => new Uint8Array(await readFile(inside(path))),
        readText: async (path) => readFile(inside(path), "utf8"),
        changedAt: async (path) => (await stat(inside(path))).mtimeMs,
    };
}
