/** Finds what belongs together in two lists: the lines of two texts, or the calls of two runs. */

/** Whether two texts are the same, as far as the recording has kept them. It ends a text it has cut with "…", and what followed nobody knows. */
export function isSameText(before: string | null | undefined, after: string | null | undefined): boolean {
    if (before === after) return true;
    if (!before || !after) return false;
    return [before, after].some((text) => text.length > 1 && text.endsWith("…") && [before, after].every((each) => each.startsWith(text.slice(0, -1))));
}

/** What is shown of a long text before the place where it begins to differ. */
const CHARACTERS_AROUND = 40;

/** From where on two texts are worth showing: the beginning, or for long ones shortly before the place where they begin to differ. @param most Characters that are shown. */
export function startOfDifference(before: string, after: string, most: number): number {
    let same = 0;
    while (same < before.length && before[same] === after[same]) same++;
    return Math.max(before.length, after.length) > most && same > most / 2 ? Math.max(same - CHARACTERS_AROUND, 0) : 0;
}

/** A line that only one of two texts has, counted from 1. */
export interface ChangedLine {
    before: number | null;
    after: number | null;
    text: string;
}

/** Entries of one list times entries of the other. More would keep the user waiting. */
const MOST_CELLS = 36_000_000;

/** The places of as many equal entries as possible, in the order of both lists. Null never equals anything. */
function matchEqual(before: Array<string | null>, after: Array<string | null>): Array<[before: number, after: number]> {
    const isEqual = (row: number, column: number) => before[row] === after[column] && before[row] !== null;
    let start = 0;
    while (start < before.length && start < after.length && isEqual(start, start)) start++;
    let [rows, columns] = [before.length, after.length];
    while (rows > start && columns > start && isEqual(rows - 1, columns - 1)) [rows, columns] = [rows - 1, columns - 1];
    const pairs = before.slice(0, start).map((_, index): [number, number] => [index, index]);
    if ((rows - start) * (columns - start) <= MOST_CELLS) {
        const width = columns - start + 1;
        /** How many entries the rests of both lists have in common, by the ones they begin with. */
        const common = new Uint16Array((rows - start + 1) * width);
        const at = (row: number, column: number) => common[(row - start) * width + column - start] ?? 0;
        for (let row = rows - 1; row >= start; row--)
            for (let column = columns - 1; column >= start; column--)
                common[(row - start) * width + column - start] = isEqual(row, column)
                    ? at(row + 1, column + 1) + 1
                    : Math.max(at(row + 1, column), at(row, column + 1));
        for (let [row, column] = [start, start]; row < rows && column < columns;) {
            if (isEqual(row, column)) pairs.push([row++, column++]);
            else if (at(row + 1, column) >= at(row, column + 1)) row++;
            else column++;
        }
    }
    return [...pairs, ...before.slice(rows).map((_, index): [number, number] => [rows + index, columns + index])];
}

/** Equal entries first, and between them those that are at least alike, each entry with what makes it equal and what makes it alike. */
export function matchAlike(
    before: Array<[equal: string, alike: string]>,
    after: Array<[equal: string, alike: string]>,
): Array<[before: number, after: number]> {
    const equal = matchEqual(...([before, after].map((list) => list.map(([text]) => text)) as [string[], string[]]));
    const [rough, others] = [before, after].map((list) => list.map(([, text]) => text)) as [string[], string[]];
    let [row, column] = [0, 0];
    return [...equal, null].flatMap((next) => {
        const [nextRow, nextColumn] = next ?? [before.length, after.length];
        const alike = matchEqual(rough.slice(row, nextRow), others.slice(column, nextColumn)).map(([i, j]): [number, number] => [row + i, column + j]);
        [row, column] = [nextRow + 1, nextColumn + 1];
        return next ? [...alike, next] : alike;
    });
}

/**
 * Compares two texts line by line. A line belongs to an equal one when both are the only ones of their text, or stand next to lines that
 * belong together. A lonely brace could be the one of any block.
 */
export function compareTexts(before: string[], after: string[]) {
    const onlyOnes = (lines: string[]) => {
        const counts = new Map<string, number>();
        for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
        return lines.map((line) => (counts.get(line) === 1 && /\w/.test(line) ? line : null));
    };
    const found = matchEqual(onlyOnes(before), onlyOnes(after));
    const stayed = new Map(found);
    const taken = new Set(found.map(([, line]) => line));
    /** From a pair on, in one direction. */
    const spread = (row: number, column: number, step: 1 | -1) => {
        for (let [i, j] = [row + step, column + step]; i >= 0 && i < before.length && j >= 0 && j < after.length; [i, j] = [i + step, j + step]) {
            if (stayed.has(i) || taken.has(j) || before[i] !== after[j]) return;
            stayed.set(i, j);
            taken.add(j);
        }
    };
    // Both texts begin and end together.
    spread(-1, -1, 1);
    for (const [row, column] of found) spread(row, column, 1);
    spread(before.length, after.length, -1);
    for (const [row, column] of found.toReversed()) spread(row, column, -1);

    const changes: ChangedLine[] = [];
    let column = 0;
    const addUntil = (end: number) => {
        for (; column < end; column++) changes.push({ before: null, after: column + 1, text: after[column] ?? "" });
        column++;
    };
    before.forEach((text, row) => {
        const line = stayed.get(row);
        if (line === undefined) changes.push({ before: row + 1, after: null, text });
        else addUntil(line);
    });
    addUntil(after.length);
    return {
        /** The number of each line of the text before in the other one. Null when it has gone. */
        lines: before.map((_, row) => (stayed.has(row) ? (stayed.get(row) ?? 0) + 1 : null)),
        changes,
    };
}
