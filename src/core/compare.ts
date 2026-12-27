/** Puts two runs of the same class next to each other: what has changed in the code, and from where on they went different ways. */
import { compareTexts, isSameText, matchAlike, type ChangedLine } from "./matching";
import { wayTo } from "./paths";
import type { Call, Recording } from "./recording";
import type { Source } from "./run";

export interface ComparedRun {
    recording: Recording;
    /** The code as it was when the run ended. */
    sources: Record<string, Source>;
    builtAt: number;
    /** The folder of the project. The same project can lie in two of them. */
    root: string;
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
    /** When the text alone does not tell the difference, such as between 5 and an OptionSetValue of 5. */
    types: { before: string; after: string } | null;
}

interface PairOfCalls {
    before: number | null;
    after: number | null;
}

/** What to call a new record in the texts. Without a number it is the one a step on Create is for. */
type NameRecord = (number: number | null, isOfOneRun: boolean) => string;

const nameInEnglish: NameRecord = (number, isOfOneRun) => (number === null ? "the new record" : `new record ${number}${isOfOneRun ? " of this run only" : ""}`);

type Plain = (text: string) => string;

export interface Comparison {
    changes: Array<{ file: string; lines: ChangedLine[] }>;
    /** Null when the runs never went different ways. */
    parting: { before: Exit; after: Exit } | null;
    isOtherBuild: boolean;
    /** Without them there is no way to compare. A run has none without a PDB, or when it ends before the code of the plug-in. */
    haveSteps: boolean;
    /** What two runs that both failed have different: the error, or only the line it came from, as far as that is known. Null unless both failed. */
    failure: "sameError" | "otherPlace" | "otherError" | null;
    /** How many steps on changed lines were passed over up to there. Nothing on the other side stands for them. */
    passed: { before: number; after: number };
    /** The variables that got another value on the common way, each with the first one. */
    values: OtherValue[];
    /** The numbers of the calls that belong together. Null where only the other run has made one. */
    calls: PairOfCalls[];
    /** Texts of each run in which the ids of the records it has created have names. Records that belong together have the same one. */
    plain: { before: Plain; after: Plain };
    /** Files whose code is not known of both builds. Nobody knows which of their lines stand for each other. */
    unknownFiles: string[];
    /** Both runs went through one of these, so that the way was only compared by the numbers of its lines. */
    isByNumbers: boolean;
    /** The number of steps that could be compared, when a long run has left out what follows. */
    until: number | null;
}

interface Place {
    file: string;
    line: number;
}

/** Something on the way of a run: a line that is about to run, or an exception. */
interface Mark {
    /** The line, or the last one before the exception. -1 before the first one. */
    step: number;
    thrown: number | null;
}

/** The way of a run up to the first gap. */
function wayOf({ events }: Recording) {
    const marks: Mark[] = [];
    let [steps, thrown] = [0, 0];
    const gap = events.findIndex(([kind]) => kind === "skip");
    for (const [kind] of gap < 0 ? events : events.slice(0, gap)) {
        if (kind === "l") marks.push({ step: steps++, thrown: null });
        if (kind === "x") marks.push({ step: steps - 1, thrown: thrown++ });
    }
    const hasGap = gap >= 0;
    // The helper shortens a very large recording to its end. The exceptions before that say nothing about the way.
    return { marks: hasGap && !steps ? [] : marks, hasGap };
}

interface Known {
    text: string;
    type: string;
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
            frames.set(event[1], values.set(event[2], { text: event[4], type: event[3], step: current.get(event[1]) ?? -1 }));
        }
        return isRead ? (frames.get(frame) ?? new Map<string, Known>()) : null;
    };
}

/** The place of a step in the code of the later build. Null for a line that only one of them has. */
type PlaceOf = (step: Place) => string | null;

/** Whether the file of a step is known of both builds. */
type IsKnown = (step: Place) => boolean;

/** Whether the line of a step only closes a block. It leads nowhere and could belong to any block. One that opens a block tells that the run went into it. */
type IsEnd = (step: Place) => boolean;

/** Which lines of the two builds stand for each other. */
function matchLines(before: ComparedRun, after: ComparedRun) {
    const changes: Comparison["changes"] = [];
    const unknown = new Map<string, string>();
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
    const isOtherBuild = before.builtAt !== after.builtAt || before.root !== after.root;
    for (const [name, file] of isOtherBuild ? new Map([...old, ...fresh]) : []) {
        const [was, is] = [linesOf(before, old.get(name)), linesOf(after, fresh.get(name))];
        if (!was || !is) {
            unknown.set(name, file);
            continue;
        }
        const { lines, changes: changed } = compareTexts(was, is);
        if (!changed.length) continue;
        changes.push({ file, lines: changed });
        moved.set(name, { after: lines, added: new Set(changed.map((line) => line.after)) });
    }

    /** The other way round: the name of a file of one run. */
    const namesIn = (files: Map<string, string>) => {
        const names = new Map([...files].map(([name, file]) => [file, name]));
        return (file: string) => names.get(file) ?? file;
    };
    const [nameBefore, nameAfter] = [namesIn(old), namesIn(fresh)];
    const placesIn = (nameOf: (file: string) => string, lineIn: (name: string, line: number) => number | null): PlaceOf => {
        return ({ file, line }) => {
            const name = nameOf(file);
            const place = lineIn(name, line);
            return place === null ? null : `${name}:${place}`;
        };
    };
    const isEndIn =
        (run: ComparedRun): IsEnd =>
        ({ file, line }) =>
            /^\s*\}[^\w{]*$/.test(linesOf(run, file)?.[line - 1] ?? "");
    return {
        isOtherBuild,
        isByNumbers: [...unknown.keys()].some((name) => old.has(name) && fresh.has(name)),
        changes,
        unknownFiles: [...unknown.values()],
        isKnownBefore: (({ file }) => !unknown.has(nameBefore(file))) satisfies IsKnown,
        isKnownAfter: (({ file }) => !unknown.has(nameAfter(file))) satisfies IsKnown,
        isEndBefore: isEndIn(before),
        isEndAfter: isEndIn(after),
        placeBefore: placesIn(nameBefore, (name, line) => {
            const lines = moved.get(name);
            return lines ? (lines.after[line - 1] ?? null) : line;
        }),
        placeAfter: placesIn(nameAfter, (name, line) => (moved.get(name)?.added.has(line) ? null : line)),
    };
}

export const NEW_RECORD = "<new record>";

const GUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** The ids of the records a call has created. */
function createdBy({ message, answer }: Call): string[] {
    const isCreate = message === "Create" || message === "CreateMultiple" || (message === "Upsert" && answer?.includes("RecordCreated: true"));
    return isCreate ? (answer?.match(GUID) ?? []) : [];
}

const naming =
    (names: Map<string, string>): Plain =>
    (text) =>
        text
            .replace(GUID, (id) => names.get(id.toLowerCase()) ?? id)
            // The recording may have cut the last one. Of a few characters nobody can say whether they begin an id, so they do not count.
            .replace(/\b[0-9a-f][0-9a-f-]*(?=…$)/i, (start) =>
                start.length < 8 ? "" : ([...names].find(([id]) => id.startsWith(start.toLowerCase()))?.[1] ?? start),
            );

/** Texts of a run in which every record it has created has the same name instead of its id. */
export const plainOf = ({ calls, newId }: Recording): Plain =>
    naming(new Map([...calls.flatMap(createdBy), newId ?? ""].map((id) => [id.toLowerCase(), NEW_RECORD])));

/** Which calls of the two runs belong together: those of the same line with the same request, and between them those of the same line. */
function matchCalls(
    before: Recording,
    after: Recording,
    { placeBefore, placeAfter, isKnownBefore, isKnownAfter }: ReturnType<typeof matchLines>,
    nameRecord: NameRecord,
): Pick<Comparison, "calls" | "plain"> {
    // A run without lines, or with a gap, does not know where all its calls come from.
    const arePlacesKnown = [before, after].every(({ calls }) => calls.every(({ step }) => step !== null));
    const keysOf = (recording: Recording, placeOf: PlaceOf, isKnown: IsKnown) => {
        const { calls, steps } = recording;
        const plain = plainOf(recording);
        return calls.map(({ step, message, table, request }): [string, string] => {
            const at = arePlacesKnown && step !== null ? steps[step] : undefined;
            const alike = [message, table, at && ((isKnown(at) && placeOf(at)) || "changed")].join(" ");
            return [`${alike}\n${plain(request)}`, alike];
        });
    };
    const calls: PairOfCalls[] = [];
    let [i, j] = [0, 0];
    const addUntil = (row: number, column: number) => {
        while (i < row) calls.push({ before: i++, after: null });
        while (j < column) calls.push({ before: null, after: j++ });
    };
    for (const [row, column] of matchAlike(keysOf(before, placeBefore, isKnownBefore), keysOf(after, placeAfter, isKnownAfter))) {
        addUntil(row, column);
        calls.push({ before: i++, after: j++ });
    }
    addUntil(before.calls.length, after.calls.length);

    const names = { before: new Map<string, string>(), after: new Map<string, string>() };
    if (before.newId) names.before.set(before.newId, nameRecord(null, false));
    if (after.newId) names.after.set(after.newId, nameRecord(null, false));
    let count = 0;
    for (const pair of calls) {
        const idsOf = ({ calls }: Recording, call: number | null) => (call === null || !calls[call] ? [] : createdBy(calls[call]));
        const [old, fresh] = [idsOf(before, pair.before), idsOf(after, pair.after)];
        for (let index = 0; index < Math.max(old.length, fresh.length); index++) {
            const [was, is] = [old[index], fresh[index]];
            const name = nameRecord(++count, !was || !is);
            if (was) names.before.set(was, name);
            if (is) names.after.set(is, name);
        }
    }
    return { calls, plain: { before: naming(names.before), after: naming(names.after) } };
}

/** Compares the variables at one common step after another. */
function matchValues(before: Recording, after: Recording, plain: Comparison["plain"], isKnownAfter: IsKnown) {
    const values: OtherValue[] = [];
    const [valuesBefore, valuesAfter] = [valuesAlong(before), valuesAlong(after)];
    /** The calls of methods that belong together, by their number in the run before, each with its last common step. */
    const frames = new Map<number, { frame: number; before: number; after: number }>();
    const taken = new Set<number>();
    const add = (value: OtherValue) => {
        const isKnown = values.some(({ method, name }) => method === value.method && name === value.name);
        if (!isKnown && (value.types || !isSameText(plain.before(value.was), plain.after(value.is)))) values.push(value);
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
            for (const [name, { text, type, step }] of valuesBefore(i) ?? []) {
                const other = others?.get(name);
                // Lines that only have the same number may be two moments of the same way.
                if (!other || !isKnownAfter(is)) continue;
                const places = { before: since(step, last?.before, i), after: since(other.step, last?.after, j) };
                add({ ...places, method: is.method, name, was: text, is: other.text, types: type === other.type ? null : { before: type, after: other.type } });
            }
            frames.set(was.frame, { frame: is.frame, before: i, after: j });
            taken.add(is.frame);
            return true;
        },
    };
}

export function compareRuns(before: ComparedRun, after: ComparedRun, nameRecord = nameInEnglish): Comparison {
    const [old, fresh] = [before.recording, after.recording];
    const matched = matchLines(before, after);
    const { calls, plain } = matchCalls(old, fresh, matched, nameRecord);
    const { values, add, pass } = matchValues(old, fresh, plain, matched.isKnownAfter);
    const [{ marks: oldWay, hasGap: hasOldGap }, { marks: freshWay, hasGap: hasFreshGap }] = [wayOf(old), wayOf(fresh)];
    const passed = { before: 0, after: 0 };
    const placeIn = ({ steps }: Recording, mark: Mark | undefined): Place | undefined => (mark?.thrown === null ? steps[mark.step] : undefined);

    const lineOf = ({ steps }: Recording, step: number | null, placeOf: PlaceOf) => (step !== null && steps[step] ? placeOf(steps[step]) : undefined);

    /** Goes on by one step or exception that both have. False when there is none. */
    const goOn = (was: Mark, is: Mark): boolean => {
        if (was.thrown === null || is.thrown === null) {
            const [one, other] = [placeIn(old, was), placeIn(fresh, is)];
            return one !== undefined && other !== undefined && matched.placeBefore(one) === matched.placeAfter(other) && pass(was.step, is.step);
        }
        const [one, other] = [old.exceptions[was.thrown], fresh.exceptions[is.thrown]];
        // One error often follows another of the same type, so it has to come from the same line, or from changed ones on both sides.
        if (!one || !other || one.type !== other.type || lineOf(old, one.step, matched.placeBefore) !== lineOf(fresh, other.step, matched.placeAfter))
            return false;
        const at = other.step === null ? undefined : fresh.steps[other.step];
        const method = fresh.steps[is.step]?.method ?? "";
        if (!at || matched.isKnownAfter(at))
            add({ before: was.step, after: is.step, method, name: one.type, was: one.message, is: other.message, types: null });
        return true;
    };

    let [i, j] = [0, 0];
    /** Behind the last step that says something about the way. */
    let end = { before: 0, after: 0 };
    let isParted = false;
    while (!isParted) {
        const [was, is] = [oldWay[i], freshWay[j]];
        const [one, other] = [placeIn(old, was), placeIn(fresh, is)];
        // Lines that have changed belong together, however many there are on each side.
        if (one && matched.placeBefore(one) === null) {
            passed.before++;
            end = { before: ++i, after: j };
        } else if (other && matched.placeAfter(other) === null) {
            passed.after++;
            end = { before: i, after: ++j };
        } else if (was && is && goOn(was, is)) end = { before: ++i, after: ++j };
        else if (one && matched.isEndBefore(one)) i++;
        else if (other && matched.isEndAfter(other)) j++;
        else if (!was || !is) break;
        else isParted = true;
    }

    const [isOldOver, isFreshOver] = [i === oldWay.length, j === freshWay.length];
    const isAtGap = (isOldOver && hasOldGap) || (isFreshOver && hasFreshGap);
    const haveSteps = old.steps.length > 0 && fresh.steps.length > 0;
    const hasOtherEnd = !isOldOver || !isFreshOver || Boolean(old.crash) !== Boolean(fresh.crash);
    const lastStep = (way: Mark[], at: number) => way[at - 1]?.step ?? -1;
    const exitOf = (way: Mark[], last: number, at: number): Exit => ({
        step: lastStep(way, last) < 0 ? null : lastStep(way, last),
        thrown: way[at]?.thrown ?? null,
    });
    const failureOf = (): Comparison["failure"] => {
        if (!old.crash || !fresh.crash) return null;
        const [was, is] = [old.crash, fresh.crash];
        const isSameMessage = (one: string, other: string) => isSameText(plain.before(one), plain.after(other));
        const isSameError =
            was.origin.type === is.origin.type && isSameMessage(was.origin.message, is.origin.message) && isSameMessage(was.message, is.message);
        if (!isSameError) return "otherError";
        const placeOf = ({ steps }: Recording, { origin }: typeof was, placeIn: PlaceOf, isKnown: IsKnown) => {
            const at = origin.step === null ? undefined : steps[origin.step];
            return at && isKnown(at) ? placeIn(at) : undefined;
        };
        const [one, other] = [placeOf(old, was, matched.placeBefore, matched.isKnownBefore), placeOf(fresh, is, matched.placeAfter, matched.isKnownAfter)];
        return one === undefined || other === undefined || one === other ? "sameError" : "otherPlace";
    };
    return {
        isOtherBuild: matched.isOtherBuild,
        haveSteps,
        failure: failureOf(),
        changes: matched.changes,
        unknownFiles: matched.unknownFiles,
        isByNumbers: matched.isByNumbers,
        values,
        calls,
        plain,
        passed,
        parting: haveSteps && !isAtGap && (isParted || hasOtherEnd) ? { before: exitOf(oldWay, end.before, i), after: exitOf(freshWay, end.after, j) } : null,
        until: isAtGap ? lastStep(oldWay, i) + 1 : null,
    };
}
