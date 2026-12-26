/** What an AI reads of a run: first how it ended, then the parts it asks for, so that a long recording does not fill its context. */
import { setBy, variablesAt, type Call, type Recording, type Variable } from "../recording";
import type { CheckedNames } from "../names";
import type { Source } from "../run";

export interface AgentRun {
    id: number;
    environment: string;
    recording: Recording;
    sources: Record<string, Source>;
    /** What to know before trusting the result. */
    warnings: string[];
    /** The folder all files are named from. */
    folder: string;
}

const MOST_CALLS = 40;
const MOST_TRACES = 30;
const LINES_AROUND = 4;
const MOST_NAMES = 50;
const MOST_PLACES = 5;
/** Characters of one value: in a list, among the variables of a step, and where it is what was asked for. */
const SHORT = 300;
const MIDDLE = 1_000;
const LONG = 4_000;

export const MOST_STEPS = 60;

const cut = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length)}… (${text.length - length} more characters)` : text);
const cutOrNull = (text: string | null, length: number): string | null => (text === null ? null : cut(text, length));

const textsOf = (variables: Variable[], length: number) => Object.fromEntries(variables.map(({ name, text }) => [name, cut(text, length)]));

const isEmpty = (value: unknown): boolean => value === null || value === undefined || (typeof value === "object" && !Object.keys(value).length);

/** Leaves out what is empty, because everything in the answer costs the AI some of its context. */
const compact = <T extends object>(value: T): Partial<T> => Object.fromEntries(Object.entries(value).filter(([, each]) => !isEmpty(each))) as Partial<T>;

/** Named from the folder, when it is in it. */
function shortName(folder: string, path: string): string {
    const plain = (text: string) => text.replaceAll("\\", "/");
    const start = `${plain(folder).replace(/\/+$/, "")}/`;
    return plain(path).toLowerCase().startsWith(start.toLowerCase()) ? path.slice(start.length) : path;
}

const fileOf = ({ folder }: AgentRun, path: string): string => shortName(folder, path);

function placeOf(run: AgentRun, step: number | null) {
    const at = step === null ? undefined : run.recording.steps[step];
    return at && { step, file: fileOf(run, at.file), line: at.line };
}

const nameOf = ({ message, table }: Call): string => [message, table].filter(Boolean).join(" ");

/** The lines of a file as the build has them. Of one that has changed since, nobody knows. */
function linesOf({ sources }: AgentRun, file: string): string[] | null {
    const source = sources[file];
    return source && !source.isNewer ? source.lines : null;
}

/** The lines around the one that failed, each with its number. */
function codeAround(run: AgentRun, step: number): string[] | null {
    const at = run.recording.steps[step];
    const lines = at && linesOf(run, at.file);
    if (!lines) return null;
    const first = Math.max(at.line - 1 - LINES_AROUND, 0);
    return lines.slice(first, at.line + LINES_AROUND).map((text, index) => {
        const line = first + index + 1;
        return `${line === at.line ? ">" : " "} ${line}: ${text}`;
    });
}

function errorOf(run: AgentRun) {
    const { crash } = run.recording;
    if (!crash) return null;
    const { step, type, message } = crash.origin;
    return compact({
        type,
        message: cut(message, LONG),
        // The code may have caught it and thrown another one.
        reported: crash.message === message ? null : cut(crash.message, LONG),
        ...placeOf(run, step),
        method: step === null ? null : run.recording.steps[step]?.method,
        code: step === null ? null : codeAround(run, step),
        variables: step === null ? null : textsOf(variablesAt(run.recording, step), SHORT),
    });
}

/** How a run ended, and the way to everything else. */
export function summaryOf(run: AgentRun) {
    const { recording, warnings } = run;
    const { calls, traces, exceptions, crash, steps } = recording;
    const caught = exceptions.filter((each) => each !== crash?.origin && each.message !== crash?.message);
    return compact({
        run: run.id,
        environment: run.environment,
        outcome: crash ? "failed" : "completed",
        warnings,
        durationMs: recording.durationMs,
        error: errorOf(run),
        outputs: recording.outputs.map(({ name, type, text }) => ({ name, type, text: cut(text, LONG) })),
        target: recording.target.map(({ name, type, text }) =>
            text === null ? { column: name, isRemoved: true } : { column: name, type, text: cut(text, LONG) },
        ),
        calls: calls
            .slice(0, MOST_CALLS)
            .map((call, index) =>
                compact({ call: index, does: nameOf(call), ...placeOf(run, call.step), durationMs: call.durationMs, error: cutOrNull(call.error, SHORT) }),
            ),
        moreCalls: calls.length > MOST_CALLS ? calls.length - MOST_CALLS : null,
        traces: traces.slice(0, MOST_TRACES).map(({ step, text }) => ({ ...placeOf(run, step), text: cut(text, SHORT) })),
        moreTraces: traces.length > MOST_TRACES ? traces.length - MOST_TRACES : null,
        caught: caught.slice(0, MOST_TRACES).map(({ step, type, message }) => ({ ...placeOf(run, step), type, message: cut(message, SHORT) })),
        steps: steps.length,
    });
}

/** The names in the code that the environment does not have. */
export function namesReport({ tables, columns, wrong }: CheckedNames, folder: string) {
    const isSure = ({ kind, table }: CheckedNames["wrong"][number]) => kind === "table" || table !== null;
    const written = (list: CheckedNames["wrong"]) =>
        list.slice(0, MOST_NAMES).map(({ kind, name, table, similar, places }) =>
            compact({
                [kind]: name,
                table: kind === "column" ? table : name,
                similar,
                at: [...new Set(places.map(({ file, line, method }) => (file ? `${shortName(folder, file)}:${line}` : method)))].slice(0, MOST_PLACES),
            }),
        );
    const sure = wrong.filter(isSure);
    const unsure = wrong.filter((each) => !isSure(each));
    return compact({
        checked: { tables, columns },
        missing: written(sure),
        moreMissing: sure.length > MOST_NAMES ? sure.length - MOST_NAMES : null,
        inNoTable: written(unsure),
        moreInNoTable: unsure.length > MOST_NAMES ? unsure.length - MOST_NAMES : null,
    });
}

/** One call with everything that was asked and answered. */
export function callOf(run: AgentRun, index: number) {
    const call = run.recording.calls[index];
    if (!call) throw new Error(`Run ${run.id} has ${run.recording.calls.length} calls, counted from 0.`);
    const { request, answer, error, durationMs, step } = call;
    return compact({
        run: run.id,
        call: index,
        does: nameOf(call),
        ...placeOf(run, step),
        durationMs,
        request: cut(request, LONG),
        answer: cutOrNull(answer, LONG),
        error: cutOrNull(error, LONG),
    });
}

/** The steps up to one, each with its line, what it has set and what it has called, and all variables before the last one. */
export function stepsOf(run: AgentRun, wanted: number | null, count: number) {
    const { recording, warnings } = run;
    const { steps, calls, traces, exceptions, crash } = recording;
    if (!steps.length) throw new Error("This run has no steps, because the build has no PDB. Read its calls by their number.");
    const last = wanted ?? crash?.origin.step ?? steps.length - 1;
    if (last >= steps.length) throw new Error(`Run ${run.id} has ${steps.length} steps, counted from 0.`);
    const first = Math.max(last - count + 1, 0);
    const shown = steps.slice(first, last + 1).map(({ file, line, method }, index) => {
        const step = first + index;
        const isHere = (each: { step: number | null }) => each.step === step;
        return compact({
            ...placeOf(run, step),
            method,
            code: linesOf(run, file)?.[line - 1]?.trim(),
            set: textsOf(setBy(recording, step), SHORT),
            calls: calls.flatMap((call, number) =>
                isHere(call) ? [compact({ call: number, does: nameOf(call), answer: cutOrNull(call.answer, SHORT), error: cutOrNull(call.error, SHORT) })] : [],
            ),
            traces: traces.filter(isHere).map(({ text }) => cut(text, SHORT)),
            exceptions: exceptions.filter(isHere).map(({ type, message }) => `${type}: ${cut(message, SHORT)}`),
        });
    });
    return compact({ run: run.id, warnings, steps: steps.length, shown, variables: textsOf(variablesAt(recording, last), MIDDLE) });
}
