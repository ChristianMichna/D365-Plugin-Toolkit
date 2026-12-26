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
    error: { type: string; message: string; at: number } | null;
    methods: Array<{ name: string; file: string }>;
    events: Event[];
}

export interface Output {
    name: string;
    type: string;
    text: string;
}

/** A line that is about to run. */
export interface Step {
    /** Its place in the events. */
    at: number;
    frame: number;
    method: string;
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

export interface Trace {
    step: number | null;
    text: string;
}

/** An exception, whether the code has caught it or not. */
export interface Thrown {
    step: number | null;
    type: string;
    message: string;
}

/** The error a run has ended with. */
export interface Crash {
    /** What Dataverse would show. */
    message: string;
    type: string;
    /** Where it began. The code may have made another error of it since. */
    origin: Thrown;
}

export interface Recording {
    durationMs: number;
    outputs: Output[];
    crash: Crash | null;
    steps: Step[];
    calls: Call[];
    traces: Trace[];
    exceptions: Thrown[];
    /** Steps in the middle of a long run that are left out. */
    skipped: number;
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

export function readRecording(raw: RawRecording): Recording {
    const { events, error } = raw;
    const recording: Recording = {
        durationMs: raw.durationMs,
        outputs: raw.outputs,
        crash: null,
        steps: [],
        calls: [],
        traces: [],
        exceptions: [],
        skipped: 0,
        valuesUntil: null,
        events,
    };
    const { steps, calls, traces } = recording;
    const methods = new Map<number, { name: string; file: string }>();
    const current = new Map<number, number>();
    const stepOf = (frame: number) => current.get(frame) ?? null;
    events.forEach((event, at) => {
        switch (event[0]) {
            case "e":
                methods.set(event[1], raw.methods[event[2]] ?? { name: "", file: "" });
                break;
            case "l": {
                const [, frame, line, ms] = event;
                const { name, file } = methods.get(frame) ?? { name: "", file: "" };
                current.set(frame, steps.length);
                steps.push({ at, frame, method: name, file, line, ms });
                break;
            }
            case "c": {
                const [, frame, message, table, request, answer, refused, startMs, durationMs] = event;
                calls.push({ step: stepOf(frame), message, table, request, answer, error: refused, startMs, durationMs });
                break;
            }
            case "t":
                traces.push({ step: stepOf(event[1]), text: event[2] });
                break;
            case "x": {
                const thrown: Thrown = { step: stepOf(event[1]), type: event[2], message: event[3] };
                recording.exceptions.push(thrown);
                if (error?.at === at) recording.crash = { message: error.message, type: error.type, origin: thrown };
                break;
            }
            case "skip":
                recording.skipped += event[1];
                // What is known of a line before the gap says nothing about a call after it.
                current.clear();
                break;
            case "novalues":
                recording.valuesUntil = steps.length;
        }
    });
    if (error) recording.crash ??= { message: error.message, type: error.type, origin: { step: null, type: error.type, message: error.message } };
    return recording;
}

/** The variables of the method before a step runs, the one changed last comes first. */
export function variablesAt({ steps, events }: Recording, number: number): Variable[] {
    const step = steps[number];
    if (!step) return [];
    const before = steps.slice(0, number).findLast(({ frame }) => frame === step.frame);
    const variables = new Map<string, Variable>();
    for (let at = 0; at < step.at; at++) {
        const event = events[at];
        if (event?.[0] !== "v" || event[1] !== step.frame) continue;
        const [, , name, type, text] = event;
        variables.delete(name);
        variables.set(name, { name, type, text, isNew: before === undefined || at > before.at });
    }
    return [...variables.values()].reverse();
}

/** What each line of the method has last given a value, up to a step. */
export function valuesByLine({ steps, events }: Recording, number: number): Map<number, Variable[]> {
    const lines = new Map<number, Variable[]>();
    const step = steps[number];
    let line: number | null = null;
    let changed: Variable[] = [];
    for (let at = 0; step && at <= step.at; at++) {
        const event = events[at];
        if (event?.[0] === "v" && event[1] === step.frame) changed.push({ name: event[2], type: event[3], text: event[4], isNew: true });
        if (event?.[0] !== "l" || event[1] !== step.frame) continue;
        if (line !== null && changed.length) lines.set(line, changed);
        [line, changed] = [event[2], []];
    }
    return lines;
}
