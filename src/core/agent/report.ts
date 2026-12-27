/** What an AI reads of a run: first how it ended, then the parts it asks for, so that a long recording does not fill its context. */
import { differencesOf, isIncomplete, outcomeOf, type Fact, type Outcome } from "../outcome";
import { compareRuns, type ComparedRun, type Comparison } from "../compare";
import { isSameText, type ChangedLine } from "../matching";
import { shortName } from "../paths";
import { setBy, variablesAt, type Call, type Variable } from "../recording";
import type { CheckedNames } from "../names";

export interface AgentRun extends ComparedRun {
    id: number;
    environment: string;
    /** What has run and what it got, as a text that is the same for the same call. */
    target: string;
    inputs: string;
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
/** What is shown of a long text before the place where it begins to differ. */
const CHARACTERS_AROUND = 40;

export const MOST_STEPS = 60;

const cut = (text: string, length: number): string => (text.length > length ? `${text.slice(0, length)}… (${text.length - length} more characters)` : text);
const cutOrNull = (text: string | null, length: number): string | null => (text === null ? null : cut(text, length));

const textsOf = (variables: Variable[], length: number) => Object.fromEntries(variables.map(({ name, text }) => [name, cut(text, length)]));

const isEmpty = (value: unknown): boolean => value === null || value === undefined || (typeof value === "object" && !Object.keys(value).length);

/** Leaves out what is empty, because everything in the answer costs the AI some of its context. */
const compact = <T extends object>(value: T): Partial<T> => Object.fromEntries(Object.entries(value).filter(([, each]) => !isEmpty(each))) as Partial<T>;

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
    if (!steps.length)
        throw new Error("This run has no steps: its build has no PDB, or it ended before the code of the plug-in ran. Read its calls by their number.");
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

const MOST_CHANGES = 80;
const MOST_OTHERS = 5;

/** Like the output of a diff, with the number of each line in its own text. */
const written = ({ before, after, text }: ChangedLine): string => (before === null ? `+ ${after}: ${text}` : `- ${before}: ${text}`);

/** The last step before the runs part, and where it led. */
function exitOf(run: AgentRun, { step, thrown }: NonNullable<Comparison["parting"]>["before"]) {
    const { steps, exceptions } = run.recording;
    const codeAt = (at: number | null) => {
        const place = at === null ? undefined : steps[at];
        return place && linesOf(run, place.file)?.[place.line - 1]?.trim();
    };
    const next = step === null ? 0 : step + 1;
    const exception = thrown === null ? undefined : exceptions[thrown];
    return compact({
        ...placeOf(run, step),
        code: codeAt(step),
        variables: step === null ? null : textsOf(variablesAt(run.recording, step), SHORT),
        set: step === null ? null : textsOf(setBy(run.recording, step), SHORT),
        throws: exception && `${exception.type}: ${cut(exception.message, SHORT)}`,
        // A method that is called can be done before its caller fails.
        thrownAt: exception && exception.step !== step ? compact({ ...placeOf(run, exception.step), code: codeAt(exception.step) }) : null,
        next: steps[next] ? compact({ ...placeOf(run, next), code: codeAt(next) }) : "the end of the run",
    });
}

/** Two texts, or null when they are the same. Of long ones the part where they begin to differ. */
function others(before: string | null | undefined, after: string | null | undefined) {
    if (isSameText(before, after)) return null;
    const [was, is] = [before ?? "", after ?? ""];
    let same = 0;
    while (same < was.length && was[same] === is[same]) same++;
    const start = Math.max(was.length, is.length) > SHORT && same > SHORT / 2 ? same - CHARACTERS_AROUND : 0;
    const shown = (text: string | null | undefined) =>
        text === null || text === undefined ? null : `${start ? `(${start} characters) …` : ""}${cut(text.slice(start), SHORT)}`;
    return compact({ before: shown(before), after: shown(after) });
}

interface NamedText {
    name: string;
    type: string | null;
    text: string | null;
}

/** What two lists of named texts have different. A name that only one of them has stands there alone. */
function differences(before: NamedText[], after: NamedText[], plain: Comparison["plain"]) {
    const textOf = (found: NamedText | undefined, plainOf: (text: string) => string) => found && (found.text === null ? "(removed)" : plainOf(found.text));
    return [...new Set([...before, ...after].map(({ name }) => name))].flatMap((name) => {
        const [was, is] = [before, after].map((list) => list.find((each) => each.name === name));
        const other = others(textOf(was, plain.before), textOf(is, plain.after));
        // The number 5 and an OptionSetValue of 5 have the same text.
        const type = was?.type && is?.type && was.type !== is.type ? { before: was.type, after: is.type } : null;
        return other || type ? [compact({ name, type, ...other })] : [];
    });
}

/** How a test case ended, and what is not as expected. @param known Warnings the answer already has. */
export function caseReport(run: AgentRun, expected: Outcome | null, known: string[]) {
    const { crash } = run.recording;
    const found = differencesOf(expected, outcomeOf(run.recording));
    const textOf = (fact: Fact | null) => fact && (fact.text ?? "(removed)");
    const differences = found.slice(0, MOST_OTHERS).map(({ kind, expected, got }) => {
        const { before, after } = others(textOf(expected), textOf(got)) ?? {};
        const type = expected?.type !== got?.type && expected && got ? { expected: expected.type, got: got.type } : null;
        const none = kind === "error" ? "no error" : "(missing)";
        return compact({ [kind]: (expected ?? got)?.name || null, type, expected: expected ? before : none, got: got ? after : none });
    });
    return {
        run: run.id,
        result: found.length ? "otherResult" : "asExpected",
        expects: expected ? "result" : "no error",
        ...compact({
            warnings: [
                ...run.warnings.filter((each) => !known.includes(each)),
                ...(expected && isIncomplete(expected)
                    ? [
                          "The recording leaves out some of what this code writes, such as alternate keys or the values inside an ExecuteMultiple. That is not compared.",
                      ]
                    : []),
            ],
            differences,
            moreDifferences: found.length - differences.length || null,
            errorAt: found.length && crash ? placeOf(run, crash.origin.step) : null,
        }),
    };
}

/** The calls that only one of the runs has made, and those of both that asked or got something else. */
function callDifferences(before: AgentRun, after: AgentRun, { calls, plain }: Comparison) {
    const tell = (run: AgentRun, number: number | null) => {
        const call = number === null ? undefined : run.recording.calls[number];
        return call ? [compact({ call: number, does: nameOf(call), ...placeOf(run, call.step) })] : [];
    };
    const listOf = <T>(list: T[], most: number) => compact({ calls: list.slice(0, most), more: Math.max(list.length - most, 0) || null });
    const changed = calls.flatMap((pair) => {
        const was = pair.before === null ? undefined : before.recording.calls[pair.before];
        const is = pair.after === null ? undefined : after.recording.calls[pair.after];
        if (!was || !is) return [];
        const [request, answer, error] = (["request", "answer", "error"] as const).map((part) =>
            others(was[part] && plain.before(was[part]), is[part] && plain.after(is[part])),
        );
        if (!request && !answer && !error) return [];
        return [compact({ does: nameOf(is), callBefore: pair.before, callAfter: pair.after, ...placeOf(after, is.step), request, answer, error })];
    });
    return compact({
        onlyBefore: listOf(
            calls.flatMap((pair) => (pair.after === null ? tell(before, pair.before) : [])),
            MOST_CALLS,
        ),
        onlyAfter: listOf(
            calls.flatMap((pair) => (pair.before === null ? tell(after, pair.after) : [])),
            MOST_CALLS,
        ),
        changed: listOf(changed, MOST_OTHERS),
    });
}

/** Whether the runs never went different ways, as far as that can be said. */
function sameWay({ parting, passed, until }: Comparison): string | true | null {
    if (parting || until !== null) return null;
    if (!passed.before && !passed.after) return true;
    return `Only on the lines both builds have. The steps on changed lines were not compared: ${passed.before} before, ${passed.after} after.`;
}

/** What is different between two runs, and nothing of what is the same. */
export function comparisonOf(before: AgentRun, after: AgentRun) {
    const comparison = compareRuns(before, after);
    const { changes, parting, values, unknownFiles, isByNumbers, until, passed, plain, haveSteps, isOtherBuild } = comparison;
    const nameOfFile = (path: string) => shortName(after.folder, shortName(before.folder, path));
    const outcomeOf = (run: AgentRun) =>
        compact({
            run: run.id,
            outcome: run.recording.crash ? "failed" : "completed",
            error: run.recording.crash && `${run.recording.crash.origin.type}: ${cut(run.recording.crash.origin.message, SHORT)}`,
            errorAt: placeOf(run, run.recording.crash?.origin.step ?? null),
            builtAt: new Date(run.builtAt).toISOString(),
            durationMs: run.recording.durationMs,
        });
    return compact({
        before: outcomeOf(before),
        after: outcomeOf(after),
        inputs: others(before.inputs, after.inputs),
        warnings: [
            ...(before.environment === after.environment ? [] : [`The runs were in different environments: ${before.environment} and ${after.environment}.`]),
            ...(unknownFiles.length
                ? [
                      `Whether ${unknownFiles.map(nameOfFile).join(", ")} changed is not known, because the tool does not have the code of both builds.${isByNumbers ? " Lines there were only compared by their numbers, and values not at all." : ""}`,
                  ]
                : []),
            ...(haveSteps && isOtherBuild && !changes.length && !unknownFiles.length
                ? ["These are two builds, but the files the runs went through are the same. Something else may have changed, such as a constant."]
                : []),
            ...(until === null
                ? []
                : [
                      `Only the first ${until} steps could be compared, because a long run leaves out its middle. Up to there the runs did not part${isByNumbers ? ", as far as the numbers of the lines tell" : ""}${passed.before || passed.after ? ", apart from steps on changed lines, which were not compared" : ""}.`,
                  ]),
            ...[before, after].flatMap((run) => run.warnings.map((warning) => `Run ${run.id}: ${warning}`)),
        ],
        code: changes.map(({ file, lines }) =>
            compact({
                file: nameOfFile(file),
                changed: lines.slice(0, MOST_CHANGES).map(written),
                moreChanged: lines.length > MOST_CHANGES ? lines.length - MOST_CHANGES : null,
            }),
        ),
        firstOtherValues: values
            .slice(0, MOST_OTHERS)
            .map(({ name, types, was, is, ...value }) =>
                compact({ name, ...placeOf(after, value.after), type: types, ...others(plain.before(was), plain.after(is)) }),
            ),
        moreOtherValues: values.slice(MOST_OTHERS).map(({ name }) => name),
        parting: parting && { before: exitOf(before, parting.before), after: exitOf(after, parting.after) },
        sameWay: haveSteps ? sameWay(comparison) : null,
        outputs: differences(before.recording.outputs, after.recording.outputs, plain),
        target: differences(before.recording.target, after.recording.target, plain),
        calls: callDifferences(before, after, comparison),
    });
}
