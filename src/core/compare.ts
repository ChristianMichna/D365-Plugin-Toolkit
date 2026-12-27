/** Puts two runs of the same class next to each other: what has changed in the code, and from where on they went different ways. */
import { wayTo } from "./paths";
import type { Recording } from "./recording";
import type { Source } from "./run";

export interface ComparedRun {
    recording: Recording;
    /** The code as it was when the run ended. */
    sources: Record<string, Source>;
    builtAt: number;
    /** The folder of the project. The same project can lie in two of them. */
    root: string;
}

/** A line that only one of two texts has, counted from 1. */
export interface ChangedLine {
    before: number | null;
    after: number | null;
    text: string;
}

/** Where one of the runs left the common way. */
interface Exit {
    /** The last step before. Null when the runs had none in common. */
    step: number | null;
    /** The number of the exception that led away. Null when it was another line, or the end. */
    thrown: number | null;
}

interface OtherValue {
    /** The steps since which it is another one. */
    before: number;
    after: number;
    method: string;
    /** A variable, or the type of an exception with another message. */
    name: string;
    was: string;
    is: string;
}

export interface Comparison {
    changes: Array<{ file: string; lines: ChangedLine[] }>;
    /** Null when the runs never went different ways. */
    parting: { before: Exit; after: Exit } | null;
    /** How many steps on changed lines were passed over up to there. Nothing on the other side stands for them. */
    passed: { before: number; after: number };
    /** The variables that got another value on the common way, each with the first one. */
    values: OtherValue[];
    /** Files whose code is not known of both builds, so that only the numbers of their lines count. */
    unknownFiles: string[];
    /** The number of steps that could be compared, when a long run has left out what follows. */
    until: number | null;
}

/** Lines of one text times lines of the other. More would keep the user waiting. */
const MOST_CELLS = 36_000_000;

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
    const common = new Uint16Array(isTooLong ? 0 : (old.length + 1) * width);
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
export function linesAfter(count: number, changes: ChangedLine[]): Array<number | null> {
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
export function withoutNewIds({ calls }: Recording): (text: string) => string {
    const created = calls.flatMap(({ message, answer }) => (message === "Create" ? (answer?.match(GUID) ?? []) : []));
    return (text) => text.replace(GUID, (id) => (created.includes(id) ? `new record ${created.indexOf(id) + 1}` : id));
}

/** Something on the way of a run: a line that is about to run, or an exception. */
interface Mark {
    /** The line, or the last one before the exception. -1 before the first one. */
    step: number;
    thrown: number | null;
}

/** The way of a run up to the first gap. */
function wayOf({ events }: Recording): Mark[] {
    const marks: Mark[] = [];
    let [steps, thrown] = [0, 0];
    for (const [kind] of events) {
        if (kind === "skip") break;
        if (kind === "l") marks.push({ step: steps++, thrown: null });
        if (kind === "x") marks.push({ step: steps - 1, thrown: thrown++ });
    }
    return marks;
}

interface Known {
    text: string;
    /** The step that has set it. -1 for what the method was called with. */
    step: number;
}

/** Reads the variables of a method before one step after another. Null once the run has stopped reading them. */
function valuesAlong({ events, steps }: Recording): (step: number) => Map<string, Known> | null {
    const frames = new Map<number, Map<string, Known>>();
    const current = new Map<number, number>();
    let [at, count, isRead] = [0, 0, true];
    return (step) => {
        const { at: end = 0, frame = 0 } = steps[step] ?? {};
        for (; at < end; at++) {
            const event = events[at];
            if (event?.[0] === "l") current.set(event[1], count++);
            if (event?.[0] === "novalues") isRead = false;
            if (event?.[0] !== "v") continue;
            const values = frames.get(event[1]) ?? new Map<string, Known>();
            frames.set(event[1], values.set(event[2], { text: event[4], step: current.get(event[1]) ?? -1 }));
        }
        return isRead ? (frames.get(frame) ?? new Map<string, Known>()) : null;
    };
}

/** Which lines of the two builds stand for each other. */
function matchLines(before: ComparedRun, after: ComparedRun) {
    const changes: Comparison["changes"] = [];
    const unknownFiles: string[] = [];
    const filesOf = ({ recording }: ComparedRun) => new Set(recording.steps.map(({ file }) => file));
    const [filesBefore, filesAfter] = [filesOf(before), filesOf(after)];
    /** The files of a run by a name they have in both: their own, or the way to them when the project lies in two folders. */
    const byName = (files: Set<string>, root: string) =>
        new Map([...files].map((file) => [filesBefore.has(file) && filesAfter.has(file) ? file : wayTo(root, file), file]));
    const [old, fresh] = [byName(filesBefore, before.root), byName(filesAfter, after.root)];
    const linesOf = ({ sources }: ComparedRun, path: string | undefined) => {
        const source = sources[path ?? ""];
        return source && !source.isNewer ? source.lines : null;
    };

    /** For each file that has changed the lines that have stayed, and those that are new. */
    const moved = new Map<string, { after: Array<number | null>; added: Set<number | null> }>();
    const isSameBuild = before.builtAt === after.builtAt && before.root === after.root;
    for (const [name, file] of isSameBuild ? [] : new Map([...old, ...fresh])) {
        const [was, is] = [linesOf(before, old.get(name)), linesOf(after, fresh.get(name))];
        if (!was || !is) {
            unknownFiles.push(file);
            continue;
        }
        const lines = changedLines(was, is);
        if (!lines.length) continue;
        changes.push({ file, lines });
        moved.set(name, { after: linesAfter(was.length, lines), added: new Set(lines.map((line) => line.after)) });
    }

    /** The place of a step in the code of the later build. Null for a line that only one of them has. */
    const placesIn = (files: Map<string, string>, lineIn: (name: string, line: number) => number | null) => {
        const names = new Map([...files].map(([name, file]) => [file, name]));
        return ({ file, line }: { file: string; line: number }) => {
            const name = names.get(file) ?? file;
            const place = lineIn(name, line);
            return place === null ? null : `${name}:${place}`;
        };
    };
    return {
        changes,
        unknownFiles,
        placeBefore: placesIn(old, (name, line) => {
            const lines = moved.get(name);
            return lines ? (lines.after[line - 1] ?? null) : line;
        }),
        placeAfter: placesIn(fresh, (name, line) => (moved.get(name)?.added.has(line) ? null : line)),
    };
}

/** Compares the variables at one common step after another. */
function matchValues(before: Recording, after: Recording) {
    const values: OtherValue[] = [];
    const [plainBefore, plainAfter] = [withoutNewIds(before), withoutNewIds(after)];
    const [valuesBefore, valuesAfter] = [valuesAlong(before), valuesAlong(after)];
    /** The calls of methods that belong together, by their number in the run before, each with its last common step. */
    const frames = new Map<number, { frame: number; before: number; after: number }>();
    const taken = new Set<number>();
    const add = (value: OtherValue) => {
        const isKnown = values.some(({ method, name }) => method === value.method && name === value.name);
        if (!isKnown && plainBefore(value.was) !== plainAfter(value.is)) values.push(value);
    };
    /** The step that has set a value, but none before the last one at which both were the same. */
    const since = (setBy: number, common: number | undefined, now: number) => {
        const step = Math.max(setBy, common ?? -1);
        return step < 0 ? now : step;
    };
    return {
        values,
        add,
        /** False when they are lines of different calls of a method. */
        pass: (i: number, j: number): boolean => {
            const [was, is] = [before.steps[i], after.steps[j]];
            if (!was || !is) return false;
            const last = frames.get(was.frame);
            if (last ? last.frame !== is.frame : taken.has(is.frame)) return false;
            const others = valuesAfter(j);
            for (const [name, { text, step }] of valuesBefore(i) ?? []) {
                const other = others?.get(name);
                if (other)
                    add({ before: since(step, last?.before, i), after: since(other.step, last?.after, j), method: is.method, name, was: text, is: other.text });
            }
            frames.set(was.frame, { frame: is.frame, before: i, after: j });
            taken.add(is.frame);
            return true;
        },
    };
}

export function compareRuns(before: ComparedRun, after: ComparedRun): Comparison {
    const { changes, unknownFiles, placeBefore, placeAfter } = matchLines(before, after);
    const { values, add, pass } = matchValues(before.recording, after.recording);
    const [old, fresh] = [before.recording, after.recording];
    const [oldWay, freshWay] = [wayOf(old), wayOf(fresh)];
    const passed = { before: 0, after: 0 };
    /** What a mark is in both runs. Null for a changed line. */
    const nameOf = ({ steps, exceptions }: Recording, { step, thrown }: Mark, placeOf: typeof placeAfter) => {
        if (thrown !== null) return `throws ${exceptions[thrown]?.type}`;
        return steps[step] ? placeOf(steps[step]) : null;
    };

    let [i, j] = [0, 0];
    let isParted = false;
    while (!isParted) {
        // Lines that have changed belong together, however many there are on each side.
        for (let mark = oldWay[i]; mark && nameOf(old, mark, placeBefore) === null; mark = oldWay[++i]) passed.before++;
        for (let mark = freshWay[j]; mark && nameOf(fresh, mark, placeAfter) === null; mark = freshWay[++j]) passed.after++;
        const [was, is] = [oldWay[i], freshWay[j]];
        if (!was || !is) break;
        if (nameOf(old, was, placeBefore) !== nameOf(fresh, is, placeAfter)) isParted = true;
        else if (was.thrown === null || is.thrown === null) isParted = !pass(was.step, is.step);
        else {
            const [one, other] = [old.exceptions[was.thrown], fresh.exceptions[is.thrown]];
            const method = fresh.steps[is.step]?.method ?? "";
            if (one && other) add({ before: was.step, after: is.step, method, name: one.type, was: one.message, is: other.message });
        }
        if (!isParted) [i, j] = [i + 1, j + 1];
    }

    const [isOldOver, isFreshOver] = [i === oldWay.length, j === freshWay.length];
    const isAtGap = (isOldOver && old.skipped > 0) || (isFreshOver && fresh.skipped > 0);
    const hasOtherEnd = !isOldOver || !isFreshOver || Boolean(old.crash) !== Boolean(fresh.crash);
    const lastStep = (way: Mark[], at: number) => way[at - 1]?.step ?? -1;
    const exitOf = (way: Mark[], at: number): Exit => ({ step: lastStep(way, at) < 0 ? null : lastStep(way, at), thrown: way[at]?.thrown ?? null });
    return {
        changes,
        unknownFiles,
        values,
        passed,
        parting: !isAtGap && (isParted || hasOtherEnd) ? { before: exitOf(oldWay, i), after: exitOf(freshWay, j) } : null,
        until: isAtGap ? lastStep(oldWay, i) + 1 : null,
    };
}
