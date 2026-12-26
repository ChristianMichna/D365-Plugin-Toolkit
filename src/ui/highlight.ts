/** Colours for a line of C#. It sees one line at a time, so a comment over several lines stays plain. */
const KEYWORDS =
    "abstract|as|async|await|base|bool|break|byte|case|catch|char|class|const|continue|decimal|default|do|double|else|enum|false|finally|float|for|foreach|get|if|in|int|interface|internal|is|lock|long|namespace|new|null|object|out|override|params|private|protected|public|readonly|ref|return|sealed|set|short|static|string|struct|switch|this|throw|true|try|typeof|uint|using|var|virtual|void|when|while|yield";
const TOKEN = new RegExp(`(?<comment>//.*)|(?<text>[$@]*"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)+')|(?<keyword>\\b(?:${KEYWORDS})\\b)`, "g");

export interface Token {
    text: string;
    kind: "comment" | "text" | "keyword" | null;
}

export function tokensOf(line: string): Token[] {
    const tokens: Token[] = [];
    let end = 0;
    for (const match of line.matchAll(TOKEN)) {
        if (match.index > end) tokens.push({ text: line.slice(end, match.index), kind: null });
        const kind = (["comment", "text", "keyword"] as const).find((each) => match.groups?.[each] !== undefined) ?? null;
        tokens.push({ text: match[0], kind });
        end = match.index + match[0].length;
    }
    if (end < line.length) tokens.push({ text: line.slice(end), kind: null });
    return tokens;
}
