/** The text of a C# file, read without a compiler: what matters of it, and where a run could stop. */

export const indentOf = (line: string): number => line.search(/\S|$/);

/** A comment, or a text in one of the ways C# writes it. One that has no end ends with its line, or with the file where it may go over lines. */
const NO_CODE =
    /\/\/.*|\/\*[\s\S]*?(?:\*\/|$(?![\s\S]))|\$*"""[\s\S]*?"""|(?:@\$?|\$@)"(?:[^"]|"")*(?:"|$(?![\s\S]))|\$"(?:\{(?:[^{}"\n]|"[^"\n]*")*\}|[^"\\\n{]|\\.)*"|\$?"(?:[^"\\\n]|\\.)*(?:"|$)|'(?:[^'\\\n]|\\.)+'/gm;

/** The same lines with blanks in place of texts and comments, so that only the brackets and words of the code are left. */
export const codeOnly = (lines: string[]): string[] =>
    lines
        .join("\n")
        .replace(NO_CODE, (text) => text.replace(/[^\n]/g, " "))
        .split("\n");

/** Where a bracket closes that opens at or after a place, or null. The first line is 0. */
export function closingOf(code: string[], from: { line: number; column: number }, [opens, closes]: [string, string]): { line: number; column: number } | null {
    let open = 0;
    for (let { line, column } = from; line < code.length; line++, column = 0) {
        const text = code[line] ?? "";
        for (; column < text.length; column++) {
            if (text[column] === opens) open++;
            if (text[column] === closes && --open === 0) return { line, column };
        }
    }
    return null;
}

export interface Excerpt {
    /** The first and the last line inside the class. */
    first: number;
    last: number;
    /** How far all of them are indented. */
    indent: number;
}

/**
 * The part of a file inside a class. The whole file when there is none.
 * @param code The file as `codeOnly` leaves it.
 * @param names The class with the first of these names that stands there, otherwise the first class.
 */
export function insideOf(code: string[], names: string[] = []): Excerpt {
    const whole = { first: 1, last: code.length, indent: 0 };
    const headOf = (name: string) => code.findIndex((line) => new RegExp(`\\bclass\\s+${name}\\b`).test(line));
    const head = [...names.filter((name) => /^\w+$/.test(name)), "\\w+"].map(headOf).find((line) => line >= 0);
    if (head === undefined) return whole;
    const open = code.findIndex((line, index) => index >= head && line.includes("{"));
    if (open < 0) return whole;
    const end = closingOf(code, { line: open, column: 0 }, ["{", "}"]);
    const last = end ? end.line : code.length;
    const inside = code.slice(open + 1, last).filter((line) => line.trim());
    if (!inside.length) return whole;
    return { first: open + 2, last, indent: Math.min(...inside.map(indentOf)) };
}

/** What stands before a `{` with values in it, and no statements: `new Entity("task")`, `new[]`, `=` or `is`. */
const LEADS_TO_VALUES = /\bnew\b[\w.<>,?\s[\]]*(?:\([^()]*\))?\s*$|[^=!<>]=\s*$|\b(?:is|with|switch)\s*$/;
const LEADS_TO_LAMBDA = /=>\s*$/;
/** After these a statement begins without a `;` before it. */
const LEADS_TO_STATEMENT = /^\s*(?:(?:else\s+)?(?:if|for|foreach|while|using|lock|fixed)\b.*\)|else|do|case\b.*:|default\s*:)\s*$/;
const IS_NO_STATEMENT =
    /^(?:\[|[{}]|(?:public|private|protected|internal|static|override|async|abstract|virtual|sealed|partial|const|readonly|case|default|else$|try|finally)\b)/;

/** What is open at a place in the code: a bracket, and in it a part of a statement. */
interface Open {
    hasValues: boolean;
    /** How many `(` are open. */
    round: number;
    /** What stands there of the statement so far. */
    text: string;
}

/** The lines at which a statement seems to begin. Only a recording knows them for certain. @param code The file as `codeOnly` leaves it. */
export function statementsIn(code: string[], { first, last }: Excerpt): Set<number> {
    const statements = new Set<number>();
    const outer: Open[] = [];
    const nothing = { hasValues: false, round: 0, text: "" };
    let now: Open = nothing;
    const read = (sign: string) => {
        if (sign === "{") {
            const hasValues = LEADS_TO_VALUES.test(now.text) || (now.hasValues && !LEADS_TO_LAMBDA.test(now.text));
            outer.push(now);
            now = { ...nothing, hasValues };
        } else if (sign === "}") {
            const { hasValues } = now;
            now = outer.pop() ?? nothing;
            // The statement around values or a lambda goes on.
            now = { ...now, text: hasValues || now.round > 0 || LEADS_TO_LAMBDA.test(now.text) ? `${now.text}{}` : "" };
        } else if (sign === ";" && now.round === 0) now = { ...now, text: "" };
        else now = { ...now, round: now.round + (sign === "(" ? 1 : sign === ")" ? -1 : 0), text: now.text + sign };
    };
    for (let line = first; line <= last; line++) {
        const text = (code[line - 1] ?? "").trim();
        if (!text) continue;
        if (now.round === 0 && LEADS_TO_STATEMENT.test(now.text)) now = { ...now, text: "" };
        if (!now.hasValues && !now.text.trim() && !IS_NO_STATEMENT.test(text)) statements.add(line);
        for (const sign of `${text} `) read(sign);
    }
    return statements;
}
