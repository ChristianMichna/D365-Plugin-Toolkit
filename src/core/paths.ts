/** Named from the folder, when it is in it. */
export function shortName(folder: string, path: string): string {
    const plain = (text: string) => text.replaceAll("\\", "/");
    const start = `${plain(folder).replace(/\/+$/, "")}/`;
    return plain(path).toLowerCase().startsWith(start.toLowerCase()) ? path.slice(start.length) : path;
}

/** The way from a folder to a file, also to one beside it. */
export function wayTo(folder: string, path: string): string {
    const [from, to] = [folder, path].map((text) => text.split(/[\\/]+/).filter(Boolean)) as [string[], string[]];
    let common = 0;
    while (common < from.length && from[common]?.toLowerCase() === to[common]?.toLowerCase()) common++;
    return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/").toLowerCase();
}
