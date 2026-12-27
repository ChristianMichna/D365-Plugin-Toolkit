/** The text of a C# file, read without a compiler: what matters of it, and where a run could stop. */

const indentOf = (line: string): number => line.search(/\S|$/);

export interface Excerpt {
    /** The first and the last line inside the class. */
    first: number;
    last: number;
    /** How far all of them are indented. */
    indent: number;
}

/** The part of a file inside its class. The whole file when the class does not stand there. @param name Without one, the first class. */
export function insideOf(lines: string[], name?: string): Excerpt {
    const whole = { first: 1, last: lines.length, indent: 0 };
    const heads = lines.flatMap((line, index) => (/^\s*(?!\/\/|\*)(?:[\w[\]]+\s+)*class\s+\w/.test(line) ? [index] : []));
    const head = heads.find((index) => name && new RegExp(`\\bclass\\s+${name}\\b`).test(lines[index] ?? "")) ?? heads[0];
    if (head === undefined) return whole;
    const open = lines.findIndex((line, index) => index >= head && line.includes("{"));
    if (open < 0) return whole;
    const depth = indentOf(lines[head] ?? "");
    const end = lines.findIndex((line, index) => index > open && line.trim() && indentOf(line) <= depth);
    const last = end < 0 ? lines.length : end;
    const inside = lines.slice(open + 1, last).filter((line) => line.trim());
    if (!inside.length) return whole;
    return { first: open + 2, last, indent: Math.min(...inside.map(indentOf)) };
}

/** The lines at which a statement seems to begin. Only a recording knows them for certain. */
export function statementsIn(lines: string[], { first, last }: Excerpt): Set<number> {
    const statements = new Set<number>();
    let before = "{";
    for (let line = first; line <= last; line++) {
        const text = (lines[line - 1] ?? "").replace(/\/\/.*$/, "").trim();
        if (!text) continue;
        const isBegin = /[;{}:)]$/.test(before);
        const isDeclaration =
            /^(?:\[|[{}]|(?:public|private|protected|internal|static|override|async|abstract|virtual|sealed|partial|const|readonly|case|default|else$|try|finally)\b)/;
        if (isBegin && !isDeclaration.test(text)) statements.add(line);
        before = text;
    }
    return statements;
}
