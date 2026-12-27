/** What the lines of a run have done, as far as the recording says so for certain. */
import { otherLines } from "./outcome";
import { setBy, type Call, type Recording, type Variable } from "./recording";

export type LineNote =
    | { kind: "thrown"; type: string; message: string; isCrash: boolean }
    | { kind: "value"; name: string; /** What it held before, where the line has only changed a part of it. */ before: string | null; text: string }
    | { kind: "call"; call: Call }
    | { kind: "trace"; text: string }
    | { kind: "condition"; isMet: boolean };

/** Such as a service, of which the recording only knows what it is. */
export const saysNothing = ({ type, text }: Variable): boolean => text === type;

type Step = Recording["steps"][number];

/** Whether something between two steps is left out of the recording. */
const hasGap = ({ events, skipped }: Recording, one: Step, other: Step): boolean =>
    skipped > 0 && events.some(([kind], at) => kind === "skip" && at > one.at && at < other.at);

/** The times each line of a file was run. Several statements of a line that follow each other are one time. */
export function visitsOf(recording: Recording, file: string): Map<number, number[]> {
    const visits = new Map<number, number[]>();
    /** By the frame. */
    const last = new Map<number, Step>();
    recording.steps.forEach((step, number) => {
        const before = last.get(step.frame);
        const isGoingOn = before?.line === step.line && !hasGap(recording, before, step);
        last.set(step.frame, step);
        if (step.file !== file || isGoingOn) return;
        visits.set(step.line, [...(visits.get(step.line) ?? []), number]);
    });
    return visits;
}

/** The steps of a time a line was run, beginning with its first one. */
function stepsOfVisit(recording: Recording, first: number): number[] {
    const visit: number[] = [];
    const { steps } = recording;
    const begin = steps[first];
    for (let number = first; begin && number < steps.length; number++) {
        const step = steps[number];
        if (step?.frame !== begin.frame) continue;
        if (step.line !== begin.line || hasGap(recording, begin, step)) break;
        visit.push(number);
    }
    return visit;
}

const GUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const ONLY_ID = new RegExp(`^(?:[\\w.]+: )?${GUID}$`, "i");
const ID = new RegExp(` ${GUID}\\b`, "gi");

/** A value in one line. The ids of records say little there. */
export function inBrief(text: string): string {
    if (!text.includes("\n")) return text;
    return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => !ONLY_ID.test(line))
        .map((line) => line.replace(ID, ""))
        .join(", ")
        .replaceAll(":, ", ": ");
}

/** What a line has made of a variable. Null when it is the same as before. */
function changeOf({ events, steps }: Recording, number: number, { name, text }: Variable): { before: string | null; text: string } | null {
    const { at = 0, frame } = steps[number] ?? {};
    const earlier = events.findLast((event, index) => index < at && event[0] === "v" && event[1] === frame && event[2] === name);
    const before = earlier?.[0] === "v" ? earlier[4] : null;
    if (before === null || before === "null") return { before: null, text: inBrief(text) };
    if (before === text) return null;
    if (!before.includes("\n") && !text.includes("\n")) return { before, text };
    const [now, was] = otherLines(text, before);
    // The names of the columns are the same, so one of them is enough.
    const column = /^[\w.]+: /.exec(now[0] ?? "")?.[0];
    const isOneColumn = now.length === 1 && was.length === 1 && column !== undefined && was[0]?.startsWith(column);
    if (isOneColumn) return { before: was[0] ?? null, text: now[0]?.slice(column.length) ?? "" };
    return { before: was.length ? was.join(", ") : null, text: now.join(", ") || inBrief(text) };
}

const isCode = (line: string) => line.trim() !== "" && !/^\s*\/\//.test(line);
const withoutTexts = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)+'/g, (text) => " ".repeat(text.length)).replace(/\/\/.*$/, "");

/** The line at which the condition of an `if` ends, and what follows it there. Null when it does not look like one. */
function endOfCondition(lines: string[], line: number): { line: number; rest: string } | null {
    if (!/^\s*(?:\}\s*)?(?:else\s+)?if\s*\(/.test(lines[line - 1] ?? "")) return null;
    let open = 0;
    for (let at = line; at <= lines.length; at++) {
        const text = withoutTexts(lines[at - 1] ?? "");
        for (let index = 0; index < text.length; index++) {
            if (text[index] === "(") open++;
            if (text[index] === ")" && --open === 0) return { line: at, rest: text.slice(index + 1).trim() };
        }
    }
    return null;
}

/** Whether the condition of an `if` was met: the line that ran next tells. Null when nobody can know. */
function conditionOf(recording: Recording, number: number, lines: string[]): boolean | null {
    const { steps, exceptions } = recording;
    const step = steps[number];
    const end = step && endOfCondition(lines, step.line);
    if (!end || exceptions.some((thrown) => thrown.step === number)) return null;
    const next = steps.find((each, index) => index > number && each.frame === step.frame);
    if (!next || hasGap(recording, step, next)) return null;
    const following = (line: number) => lines.findIndex((text, index) => index >= line && isCode(text)) + 1;
    if (end.rest && end.rest !== "{") return next.line === end.line;
    const first = following(end.line);
    // Some builds stop at the bracket, too.
    const inside = lines[first - 1]?.trim() === "{" ? following(first) : first;
    return [end.line, first, inside].includes(next.line);
}

/** What a line has done at one of the times it was run. @param first The step that time begins with. @param lines Those of its file, if they are known. */
export function notesOf(recording: Recording, first: number, lines: string[] = []): LineNote[] {
    const { calls, traces, exceptions, crash } = recording;
    const visit = stepsOfVisit(recording, first);
    const isHere = ({ step }: { step: number | null }) => step !== null && visit.includes(step);
    const changes = visit.flatMap((number) =>
        setBy(recording, number).flatMap((variable) => {
            const change = saysNothing(variable) ? null : changeOf(recording, number, variable);
            return change ? [{ kind: "value" as const, name: variable.name, isContext: variable.type.includes("ExecutionContext"), ...change }] : [];
        }),
    );
    // What a line changes in the Target also changes in the context that holds it.
    const own = changes.filter(({ isContext }) => !isContext);
    const values = (own.length ? own : changes).map(({ kind, name, before, text }): LineNote => ({ kind, name, before, text }));
    const isMet = conditionOf(recording, first, lines);
    return [
        ...exceptions
            .filter(isHere)
            .map((thrown): LineNote => ({ kind: "thrown", type: thrown.type, message: thrown.message, isCrash: thrown === crash?.origin })),
        ...values,
        ...calls.filter(isHere).map((call): LineNote => ({ kind: "call", call })),
        ...traces.filter(isHere).map(({ text }): LineNote => ({ kind: "trace", text })),
        ...(isMet === null ? [] : [{ kind: "condition" as const, isMet }]),
    ];
}
