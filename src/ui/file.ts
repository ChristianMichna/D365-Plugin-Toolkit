/** The name of a file without its folders, of Windows or not. */
export const fileName = (path: string): string => path.replace(/.*[\\/]/s, "");

export const firstLine = (text: string): string => text.split("\n", 1)[0] ?? "";
