/** What the lines of a run have done, as far as the recording says so for certain. */
import { otherLines } from "./outcome";
import { closingOf } from "./code";
import { hasGap, setBy, stepsOfVisit, type Call, type Recording, type Step, type Variable } from "./recording";

export type LineNote =
    | { kind: "thrown"; type: string; message: string; isCrash: boolean }
    | { kind: "value"; name: string; /** What it held before, where the line has only changed a part of it. */ before: string | null; text: string }
    | { kind: "call"; call: Call }
    | { kind: "trace"; text: string }
    | { kind: "condition"; isMet: boolean };

/** Such as a service, of which the recording only knows what it is. */
export const saysNothing = ({ type, text }: Variable): boolean => text === type;

/**
 * The times each line of a file was run. Several statements of a line that follow each other are one time. A lambda on the line of a statement is a method
 * of its own for the recording, but no other time of that line.
 */
export function visitsOf(recording: Recording, file: string): Map<number, number[]> {
    const visits = new Map<number, number[]>();
    /** By the frame. */
    const last = new Map<number, Step>();
    /** By the line, the length of the method around everything on it. */
    const outer = new Map<number, number>();
    for (const { file: of, line, length } of recording.steps) if (of === file) outer.set(line, Math.max(length, outer.get(line) ?? 0));
    recording.steps.forEach((step, number) => {
        const before = last.get(step.frame);
        const isGoingOn = before?.line === step.line && !hasGap(recording, before, step);
        last.set(step.frame, step);
        if (step.file !== file || isGoingOn || step.length !== outer.get(step.line)) return;
        visits.set(step.line, [...(visits.get(step.line) ?? []), number]);
    });
    return visits;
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

interface Body {
    first: number;
    last: number;
    /** The line with the last bracket when something stands behind it, which may belong to the other branch. */
    shared: number | null;
}

/** Whether another statement stands behind the one that begins at a place of a line. A stop there can be either of them. */
function isFollowed(line: string, column: number): boolean {
    let open = 0;
    for (let at = column; at < line.length; at++) {
        const sign = line[at] ?? "";
        if ("({[".includes(sign)) open++;
        if (")}]".includes(sign)) open--;
        if (sign === ";" && open === 0) return line.slice(at + 1).trim() !== "";
    }
    return false;
}

/** The lines of what an `if` runs when its condition is met. Null when it is not clear which those are. The first line is 1. @param code Without texts and comments. */
function bodyOf(code: string[], line: number): Body | null {
    // Behind the bracket of another branch the recording may only know the bracket.
    const [head] = /^\s*(?:else\s+)?if\s*(?=\()/.exec(code[line - 1] ?? "") ?? [];
    const end = head === undefined ? null : closingOf(code, { line: line - 1, column: head.length }, ["(", ")"]);
    if (!end) return null;
    const rest = code[end.line]?.slice(end.column + 1).trim() ?? "";
    // Both branches in one line look the same.
    if (/\belse\b/.test(rest)) return null;
    const isBlock = rest.startsWith("{");
    const begin = rest ? end.line : code.findIndex((text, index) => index > end.line && text.trim());
    if (begin < 0) return null;
    const column = rest ? end.column + 1 : 0;
    if (!isBlock && !code[begin]?.trim().startsWith("{"))
        return isFollowed(code[begin] ?? "", column) ? null : { first: begin + 1, last: begin + 1, shared: null };
    const close = closingOf(code, { line: begin, column }, ["{", "}"]);
    if (!close || (close.line === begin && code[begin]?.slice(close.column + 1).trim())) return null;
    const isShared = close.line > begin && code[close.line]?.trim() !== "}";
    return isShared ? { first: begin + 1, last: close.line, shared: close.line + 1 } : { first: begin + 1, last: close.line + 1, shared: null };
}

/** Whether the condition of an `if` was met: the line that ran next tells. Null when nobody can know. */
function conditionOf(recording: Recording, number: number, code: string[]): boolean | null {
    const { steps, exceptions, stoppable } = recording;
    const step = steps[number];
    const body = step && bodyOf(code, step.line);
    if (!body) return null;
    const at = steps.findIndex((each, index) => index > number && each.frame === step.frame);
    const next = steps[at];
    if (!next || hasGap(recording, step, next)) return null;
    // The condition itself may have ended with an exception, also one of a method it has called.
    if (exceptions.some((thrown) => thrown.step === null || (thrown.step >= number && thrown.step < at))) return null;
    // A build for release has no stop at a `return` or `continue`, nor at the head of an endless loop, so it can go on anywhere either way.
    const isDebugBuild = [...(stoppable.get(step.file) ?? [])].some((line) => code[line - 1]?.trim() === "{");
    if (!isDebugBuild && (body.last === step.line || next.line === step.line)) return null;
    // The next round of a `for (;;)` without brackets comes back to the same line as well.
    if (next.line === step.line && /\bfor\s*\([^)]*;\s*\)\s*$/.test(code[step.line - 2] ?? "")) return null;
    if (next.line >= body.first && next.line <= body.last) return true;
    if (next.line === body.shared) return null;
    if (body.last === step.line) return false;
    // Without a stop inside, nobody sees that it ran.
    return [...(stoppable.get(step.file) ?? [])].some((line) => line >= body.first && line <= body.last && line !== step.line) ? false : null;
}

/** The steps of lambdas on the line of a visit, up to the next visit of that line. Some run only later, when somebody asks for their result. */
function lambdasOf(recording: Recording, first: number, last: number): number[] {
    const { steps } = recording;
    const inside: number[] = [];
    const begin = steps[first];
    for (let number = first + 1; begin && number < steps.length; number++) {
        const step = steps[number];
        if (step?.file !== begin.file || step.line !== begin.line) continue;
        if (hasGap(recording, begin, step) || (step.length >= begin.length && number > last)) break;
        if (step.length < begin.length) inside.push(number);
    }
    return inside;
}

/** What a line has done at one of the times it was run. @param first The step that time begins with. @param code Its file as `codeOnly` leaves it, if it is known. */
export function notesOf(recording: Recording, first: number, code: string[] = []): LineNote[] {
    const { calls, traces, exceptions, crash } = recording;
    const visit = stepsOfVisit(recording, first);
    const all = new Set([...visit, ...lambdasOf(recording, first, visit.at(-1) ?? first)]);
    const isHere = ({ step }: { step: number | null }) => step !== null && all.has(step);
    const changes = visit.flatMap((number) =>
        setBy(recording, number).flatMap((variable) => {
            const change = saysNothing(variable) ? null : changeOf(recording, number, variable);
            return change ? [{ kind: "value" as const, name: variable.name, isContext: variable.type.includes("ExecutionContext"), ...change }] : [];
        }),
    );
    // What a line changes in the Target also changes in the context that holds it.
    const own = changes.filter(({ isContext }) => !isContext);
    const values = (own.length ? own : changes).map(({ kind, name, before, text }): LineNote => ({ kind, name, before, text }));
    const isMet = conditionOf(recording, first, code);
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
