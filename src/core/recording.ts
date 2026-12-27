/** Reads the recording of a run (helper/Helper/Recorder.cs) into what the window shows. */

type Event =
    | ["e", frame: number, method: number]
    | ["l", frame: number, line: number, ms: number]
    | ["v", frame: number, name: string, type: string, text: string]
    | [
          "c",
          frame: number,
          message: string,
          table: string | null,
          request: string,
          answer: string | null,
          error: string | null,
          startMs: number,
          durationMs: number,
      ]
    | ["t", frame: number, text: string]
    | ["x", frame: number, type: string, message: string]
    | ["skip", count: number]
    | ["novalues"];

export interface RawRecording {
    durationMs: number;
    outputs: Output[];
    target: ChangedColumn[];
    /** The id a step on Create has got for its record in this run. */
    newId?: string;
    error: { type: string; message: string; at: number } | null;
    /** With the lines in which a run can stop. */
    methods: Array<{ name: string; file: string; lines?: number[] | null }>;
    events: Event[];
}

interface Output {
    name: string;
    type: string;
    text: string;
}

/** What a step has made of a column of its target before saving. Without a text it has removed it. */
export interface ChangedColumn {
    name: string;
    type: string | null;
    text: string | null;
}

/** A line that is about to run. */
export interface Step {
    /** Its place in the events. */
    at: number;
    frame: number;
    method: string;
    /** From its first line to its last one. A lambda has the name of the method it stands in, but is shorter. */
    length: number;
    file: string;
    line: number;
    ms: number;
}

export interface Call {
    /** The number of the step that has made it. Null where that one is left out, or without a PDB. */
    step: number | null;
    message: string;
    table: string | null;
    request: string;
    answer: string | null;
    error: string | null;
    startMs: number;
    durationMs: number;
}

interface Trace {
    step: number | null;
    /** Not measured, but the time of what was recorded before it. */
    ms: number;
    text: string;
}

/** An exception, whether the code has caught it or not. */
interface Thrown {
    step: number | null;
    type: string;
    message: string;
}

/** The error a run has ended with. */
interface Crash {
    /** What Dataverse would show. */
    message: string;
    type: string;
    /** Where it began. The code may have made another error of it since. */
    origin: Thrown;
}

export interface Recording {
    durationMs: number;
    outputs: Output[];
    target: ChangedColumn[];
    newId: string | null;
    crash: Crash | null;
    steps: Step[];
    calls: Call[];
    traces: Trace[];
    exceptions: Thrown[];
    /** By the file, the lines in which a run can stop. */
    stoppable: Map<string, Set<number>>;
    /** Lines, values and other entries in the middle of a long run that are left out. */
    skipped: number;
    /** Where in the events they are missing. */
    gaps: number[];
    /** After so many steps the variables are not read any more, because that took too long. */
    valuesUntil: number | null;
    events: Event[];
}

export interface Variable {
    name: string;
    type: string;
    text: string;
    /** Changed since the line before. */
    isNew: boolean;
}

/** .NET writes FaultException`1[[Some.Fault, Some.Assembly, Version=…]] for what the code calls FaultException<Some.Fault>. */
const typeName = (type: string): string => type.replace(/`1\[\[([^,\]]+).*$/, "<$1>");

const NO_METHOD = { name: "", file: "", length: 0 };

const methodOf = (raw: RawRecording["methods"][number] | undefined): typeof NO_METHOD =>
    raw ? { name: raw.name, file: raw.file, length: Math.max(...(raw.lines ?? [0])) - Math.min(...(raw.lines ?? [0])) } : NO_METHOD;

export function readRecording(raw: RawRecording): Recording {
    const { events, error } = raw;
    const recording: Recording = {
        durationMs: raw.durationMs,
        outputs: raw.outputs,
        target: raw.target,
        newId: raw.newId ?? null,
        crash: null,
        steps: [],
        calls: [],
        traces: [],
        exceptions: [],
        stoppable: new Map(),
        skipped: 0,
        gaps: [],
        valuesUntil: null,
        events,
    };
    const { steps, calls, traces, stoppable } = recording;
    for (const { file, lines } of raw.methods) stoppable.set(file, new Set([...(stoppable.get(file) ?? []), ...(lines ?? [])]));
    const methods = new Map<number, typeof NO_METHOD>();
    const current = new Map<number, number>();
    let now = 0;
    const stepOf = (frame: number) => current.get(frame) ?? null;
    events.forEach((event, at) => {
        switch (event[0]) {
            case "e":
                methods.set(event[1], methodOf(raw.methods[event[2]]));
                break;
            case "l": {
                const [, frame, line, ms] = event;
                const { name, file, length } = methods.get(frame) ?? NO_METHOD;
                now = ms;
                current.set(frame, steps.length);
                steps.push({ at, frame, method: name, length, file, line, ms });
                break;
            }
            case "c": {
                const [, frame, message, table, request, answer, refused, startMs, durationMs] = event;
                now = startMs;
                calls.push({ step: stepOf(frame), message, table, request, answer, error: refused, startMs, durationMs });
                break;
            }
            case "t":
                traces.push({ step: stepOf(event[1]), ms: now, text: event[2] });
                break;
            case "x": {
                const thrown: Thrown = { step: stepOf(event[1]), type: typeName(event[2]), message: event[3] };
                recording.exceptions.push(thrown);
                if (error?.at === at) recording.crash = { message: error.message, type: typeName(error.type), origin: thrown };
                break;
            }
            case "skip":
                recording.skipped += event[1];
                recording.gaps.push(at);
                // What follows comes from inside the gap, and no line before it has made it.
                current.clear();
                break;
            case "novalues":
                recording.valuesUntil = steps.length;
        }
    });
    if (error && !recording.crash) {
        const { message } = error;
        const type = typeName(error.type);
        recording.crash = { message, type, origin: { step: null, type, message } };
    }
    return recording;
}

/** A step at which the variables were still read. */
const stepWithValues = ({ steps, valuesUntil }: Recording, number: number): Step | undefined =>
    valuesUntil !== null && number >= valuesUntil ? undefined : steps[number];

/** The variables of the method before a step runs, the one changed last comes first. */
export function variablesAt(recording: Recording, number: number): Variable[] {
    const { events } = recording;
    const step = stepWithValues(recording, number);
    if (!step) return [];
    const before = events.findLastIndex((event, at) => at < step.at && (event[0] === "skip" || (event[0] === "l" && event[1] === step.frame)));
    /** After a gap nobody knows which line has set them. */
    const isKnown = events[before]?.[0] !== "skip";
    const variables = new Map<string, Variable>();
    for (let at = 0; at < step.at; at++) {
        const event = events[at];
        if (event?.[0] !== "v" || event[1] !== step.frame) continue;
        const [, , name, type, text] = event;
        variables.delete(name);
        variables.set(name, { name, type, text, isNew: isKnown && at > before });
    }
    return [...variables.values()].reverse();
}

/** Whether something between two steps is left out. */
export const hasGap = ({ gaps }: Recording, one: Step, other: Step): boolean => gaps.some((at) => at > one.at && at < other.at);

/** The steps of a time a line was run. A line can hold several statements. @param first The step it begins with. */
export function stepsOfVisit(recording: Recording, first: number): number[] {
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

/** The variables of the method once the line of a step is done. */
export function variablesAfter(recording: Recording, number: number): Variable[] {
    if (!stepWithValues(recording, number)) return [];
    const all = stepsOfVisit(recording, number).flatMap((each) => setBy(recording, each));
    /** The last one first, and each only once. */
    const set = all.reverse().filter(({ name }, index) => all.findIndex((each) => each.name === name) === index);
    const before = variablesAt(recording, number).filter(({ name }) => !set.some((each) => each.name === name));
    return [...set, ...before.map((each) => ({ ...each, isNew: false }))];
}

/** What the line of a step has given a value. */
export function setBy({ steps, events }: Recording, number: number): Variable[] {
    const step = steps[number];
    const variables = new Map<string, Variable>();
    for (let at = (step?.at ?? events.length) + 1; at < events.length; at++) {
        const event = events[at];
        // The next line of the method, or a gap in which it may stand.
        if (event?.[0] === "skip" || (event?.[0] === "l" && event[1] === step?.frame)) break;
        if (event?.[0] === "v" && event[1] === step?.frame) variables.set(event[2], { name: event[2], type: event[3], text: event[4], isNew: true });
    }
    return [...variables.values()];
}
