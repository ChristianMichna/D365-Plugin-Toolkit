/** Puts two runs of the same class next to each other: what has changed in the code, and from where on they went different ways. */
import { setBy, type Recording } from "./recording";
import type { Source } from "./run";

export interface ComparedRun {
    recording: Recording;
    /** The code as it was when the run ended. */
    sources: Record<string, Source>;
    builtAt: number;
}

/** A line that only one of two texts has, counted from 1. */
export interface ChangedLine {
    before: number | null;
    after: number | null;
    text: string;
}

/** Two steps that stand for each other. */
interface Pair {
    before: number;
    after: number;
}

interface Place {
    file: string;
    line: number;
}

interface OtherValue extends Pair {
    name: string;
    was: string;
    is: string;
}

export interface Comparison {
    changes: Array<{ file: string; lines: ChangedLine[] }>;
    /** The last steps both had in common. After them, the runs went different ways. Null when they never did. */
    parting: Pair | null;
    /** The first variables that got another value on the common way. */
    values: OtherValue[];
    /** Files whose code of one of the builds is not known, so that only the numbers of their lines count. */
    unknownFiles: string[];
    /** The number of steps that could be compared, when a long run has left out what follows. */
    until: number | null;
}

const MOST_VALUES = 5;
/** Lines of one text times lines of the other. More would keep the user waiting. */
const MOST_CELLS = 4_000_000;

/** The lines to take out and to put in, in the order of the text. As few as possible, unless both texts are very long and nothing alike. */
export function changedLines(before: string[], after: string[]): ChangedLine[] {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let end = 0;
    while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
    const [old, fresh] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
    const width = fresh.length + 1;
    const isTooLong = old.length * fresh.length > MOST_CELLS;
    /** How many lines the rests of both texts have in common, by the lines they begin with. */
    const common = new Uint32Array(isTooLong ? 0 : (old.length + 1) * width);
    const at = (row: number, column: number) => common[row * width + column] ?? 0;
    for (let row = isTooLong ? -1 : old.length - 1; row >= 0; row--)
        for (let column = fresh.length - 1; column >= 0; column--)
            common[row * width + column] = old[row] === fresh[column] ? at(row + 1, column + 1) + 1 : Math.max(at(row + 1, column), at(row, column + 1));
    const lines: ChangedLine[] = [];
    let [row, column] = [0, 0];
    while (row < old.length || column < fresh.length) {
        const [was, is] = [old[row], fresh[column]];
        if (was !== undefined && was === is && !isTooLong) {
            row++;
            column++;
        } else if (was !== undefined && (is === undefined || at(row + 1, column) >= at(row, column + 1))) {
            lines.push({ before: start + ++row, after: null, text: was });
        } else {
            lines.push({ before: null, after: start + ++column, text: is ?? "" });
        }
    }
    return lines;
}

/** The line of the other text for each one that has stayed. Null for the others. */
function linesAfter(count: number, changes: ChangedLine[]): Array<number | null> {
    const removed = new Set(changes.map(({ before }) => before));
    const added = new Set(changes.map(({ after }) => after));
    let after = 1;
    return Array.from({ length: count }, (_, index) => {
        if (removed.has(index + 1)) return null;
        while (added.has(after)) after++;
        return after++;
    });
}

const GUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** A text in which the ids of the records a run has created are numbers, because each run creates others. */
function withoutNewIds({ calls }: Recording): (text: string) => string {
    const created = calls.flatMap(({ message, answer }) => (message === "Create" ? (answer?.match(GUID) ?? []) : []));
    return (text) => text.replace(GUID, (id) => (created.includes(id) ? `new record ${created.indexOf(id) + 1}` : id));
}

/** The steps up to the first gap. */
function knownSteps({ steps, events }: Recording): Recording["steps"] {
    const gap = events.findIndex(([kind]) => kind === "skip");
    return gap < 0 ? steps : steps.filter(({ at }) => at < gap);
}

/** The type of what was thrown at a step. */
const thrownAt = ({ exceptions }: Recording, step: number): string | undefined => exceptions.find((each) => each.step === step)?.type;

/** The first step from one on whose line has not changed. */
function nextKept(steps: Place[], from: number, placeOf: (step: Place) => string | null): number {
    for (let step = from; step < steps.length; step++) if (placeOf(steps[step] as Place) !== null) return step;
    return steps.length;
}

export function compareRuns(before: ComparedRun, after: ComparedRun): Comparison {
    const comparison: Comparison = { changes: [], parting: null, values: [], unknownFiles: [], until: null };
    const known = ({ recording }: ComparedRun) => ({ recording, steps: knownSteps(recording), plain: withoutNewIds(recording) });
    const [old, fresh] = [known(before), known(after)];

    /** For each file that has changed the lines that have stayed, and those that are new. */
    const moved = new Map<string, { after: Array<number | null>; added: Set<number | null> }>();
    const files = new Set([...old.recording.steps, ...fresh.recording.steps].map(({ file }) => file));
    for (const file of before.builtAt === after.builtAt ? [] : files) {
        const [was, is] = [before.sources[file], after.sources[file]];
        if (!was || !is || was.isNewer || is.isNewer) {
            // One that only one of the runs went through cannot be compared anyway.
            if ([old, fresh].every(({ recording }) => recording.steps.some((step) => step.file === file))) comparison.unknownFiles.push(file);
            continue;
        }
        const lines = changedLines(was.lines, is.lines);
        if (!lines.length) continue;
        comparison.changes.push({ file, lines });
        moved.set(file, { after: linesAfter(was.lines.length, lines), added: new Set(lines.map((line) => line.after)) });
    }

    /** Where a step stands in the code of the run after. Null on a line that has changed. */
    const placeBefore = ({ file, line }: Place) => {
        const { after } = moved.get(file) ?? {};
        const place = after ? (after[line - 1] ?? null) : line;
        return place === null ? null : `${file}:${place}`;
    };
    const placeAfter = ({ file, line }: Place) => (moved.get(file)?.added.has(line) ? null : `${file}:${line}`);

    const addValues = (pair: Pair) => {
        const values = new Map(setBy(fresh.recording, pair.after).map(({ name, text }) => [name, text]));
        for (const { name, text } of setBy(old.recording, pair.before)) {
            const other = values.get(name);
            const isKnown = comparison.values.some((each) => each.name === name);
            if (other === undefined || isKnown || comparison.values.length >= MOST_VALUES || old.plain(text) === fresh.plain(other)) continue;
            comparison.values.push({ ...pair, name, was: text, is: other });
        }
    };

    let [i, j] = [0, 0];
    let isParted = false;
    while (!isParted) {
        // Lines that have changed belong together, however many there are on each side.
        i = nextKept(old.steps, i, placeBefore);
        j = nextKept(fresh.steps, j, placeAfter);
        const [was, is] = [old.steps[i], fresh.steps[j]];
        if (!was || !is) break;
        if (placeBefore(was) !== placeAfter(is)) isParted = true;
        else {
            addValues({ before: i, after: j });
            isParted = thrownAt(old.recording, i) !== thrownAt(fresh.recording, j);
            i++;
            j++;
        }
    }
    const isAtGap = (i === old.steps.length && i < old.recording.steps.length) || (j === fresh.steps.length && j < fresh.recording.steps.length);
    const isEnd = i === old.steps.length && j === fresh.steps.length;
    if (isAtGap && !isParted) comparison.until = i;
    else if (isParted || !isEnd || Boolean(old.recording.crash) !== Boolean(fresh.recording.crash)) {
        if (i > 0 || j > 0) comparison.parting = { before: Math.max(i - 1, 0), after: Math.max(j - 1, 0) };
    }
    return comparison;
}
