/** Two runs next to each other: what came of them, what has changed in the code, and from where on they went different ways. */
import { useMemo, type ReactNode } from "react";
import { isSameInput, type Run } from "../../app/runStore";
import { compareRuns, type ComparedRun, type Comparison } from "../../core/compare";
import { compareTexts } from "../../core/matching";
import { setBy, variablesAt, type Call } from "../../core/recording";
import { nameOf } from "../../core/run";
import { fileName, firstLine } from "../file";
import { useMessages, type Messages } from "../i18n";
import { Diff } from "./Diff";

const MOST_VALUES = 5;
const MOST_CALLS = 5;
/** Of the variables at the place where the runs part. The ones changed last come first. */
const MOST_VARIABLES = 4;

const toCompare = ({ recording, sources, build }: Run): ComparedRun => ({ recording, sources, builtAt: build.builtAt, root: build.root });

const crashStep = ({ recording: { crash, steps } }: Run) => (crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined);

const callName = ({ message, table }: Call) => [message, table].filter(Boolean).join(" ");

interface Pair {
    before: Call;
    after: Call;
}

/** The calls of both that asked or got something else, with the ids of new records made the same. */
function changedCalls({ calls, plain }: Comparison, before: Run, after: Run): Pair[] {
    return calls.flatMap((pair) => {
        const was = pair.before === null ? undefined : before.recording.calls[pair.before];
        const is = pair.after === null ? undefined : after.recording.calls[pair.after];
        if (!was || !is) return [];
        const tell = (call: Call, of: (text: string) => string): Call => ({
            ...call,
            request: of(call.request),
            answer: call.answer && of(call.answer),
            error: call.error && of(call.error),
        });
        const [one, other] = [tell(was, plain.before), tell(is, plain.after)];
        return one.request === other.request && one.answer === other.answer && one.error === other.error ? [] : [{ before: one, after: other }];
    });
}

/** What the comparison comes to, in one sentence. */
function verdictOf(m: Messages["compare"], before: Run, after: Run, { parting, calls, plain }: Comparison, changed: Pair[]): string {
    const [was, is] = [before.recording.crash, after.recording.crash];
    if (was && !is) return m.fixed;
    if (!was && is) return m.broken;
    if (was && is) return parting || was.origin.type !== is.origin.type ? m.otherFailure : m.sameFailure;
    const made = ({ recording: { outputs, target } }: Run, of: (text: string) => string) =>
        JSON.stringify([...outputs, ...target].map(({ name, type, text }) => [name, type, text && of(text)]));
    const isSame =
        made(before, plain.before) === made(after, plain.after) && !changed.length && calls.every((pair) => pair.before !== null && pair.after !== null);
    return isSame ? m.sameResult : m.otherResult;
}

function Outcome({ run }: { run: Run }) {
    const m = useMessages();
    const { crash } = run.recording;
    const step = crashStep(run);
    if (!crash) return <strong className="mark good">{m.result.success}</strong>;
    return (
        <>
            <strong className="mark bad">{step ? m.result.crashAt(step.line, fileName(step.file)) : m.result.crash}</strong>
            <div>{crash.origin.message}</div>
        </>
    );
}

function Values({ of }: { of: Array<{ name: string; text: string | null }> }) {
    const m = useMessages();
    if (!of.length) return <span className="hint">{m.compare.none}</span>;
    return of.map(({ name, text }) => (
        <div key={name} className="mono">
            {name} = {text === null ? m.step.removed : text}
        </div>
    ));
}

/** Each kind of call with how often it was made. */
function Calls({ of }: { of: Call[] }) {
    const m = useMessages().compare;
    const counts = new Map<string, number>();
    for (const call of of) counts.set(callName(call), (counts.get(callName(call)) ?? 0) + 1);
    if (!of.length) return <span className="hint">{m.none}</span>;
    return [...counts].map(([name, count]) => <div key={name}>{count > 1 ? `${count} × ${name}` : name}</div>);
}

/** Where one of the runs left the common way. */
function Exit({ run, of, label }: { run: Run; of: NonNullable<Comparison["parting"]>["before"]; label: string }) {
    const m = useMessages();
    const { recording, sources } = run;
    const { steps, exceptions } = recording;
    const codeAt = (step: number) => {
        const { file = "", line = 0 } = steps[step] ?? {};
        return sources[file]?.lines[line - 1]?.trim();
    };
    const next = (of.step ?? -1) + 1;
    const thrown = of.thrown === null ? undefined : exceptions[of.thrown];
    const at = of.step === null ? undefined : steps[of.step];
    return (
        <section className="value" aria-label={label}>
            <span className="label">{label}</span>
            {of.step !== null && at && (
                <>
                    <span className="mono">
                        {m.compare.line(at.line)} {codeAt(of.step)}
                    </span>
                    {variablesAt(recording, of.step)
                        .slice(0, MOST_VARIABLES)
                        .map(({ name, text }) => (
                            <span key={name} className="mono hint">
                                {name} = {firstLine(text)}
                            </span>
                        ))}
                    {setBy(recording, of.step).map(({ name, text }) => (
                        <strong key={name} className="mono mark good">
                            {name} = {firstLine(text)}
                        </strong>
                    ))}
                </>
            )}
            {thrown && (
                <strong className="mark bad">
                    {thrown.type}: {thrown.message}
                </strong>
            )}
            <span className="hint">
                {steps[next]
                    ? m.compare.next(steps[next].line, at && at.file !== steps[next].file ? fileName(steps[next].file) : null, codeAt(next) ?? "")
                    : m.compare.end}
            </span>
        </section>
    );
}

function CallChange({ before, after }: Pair) {
    const m = useMessages();
    const parts = [
        { label: m.code.request, was: before.request, is: after.request },
        { label: m.code.answer, was: before.answer ?? "", is: after.answer ?? "" },
        { label: m.code.refused, was: before.error ?? "", is: after.error ?? "" },
    ];
    return (
        <div className="stack tight">
            <strong>{callName(after)}</strong>
            {parts
                .filter(({ was, is }) => was !== is)
                .map(({ label, was, is }) => {
                    const lines = is.split("\n");
                    return (
                        <div key={label}>
                            <span className="label">{label}</span>
                            <Diff label={`${callName(after)}: ${label}`} changes={compareTexts(was.split("\n"), lines).changes} after={lines} />
                        </div>
                    );
                })}
        </div>
    );
}

/** What the comparison leaves open. */
function Limits({ comparison, isOtherBuild }: { comparison: Comparison; isOtherBuild: boolean }) {
    const m = useMessages().compare;
    const { changes, unknownFiles, until } = comparison;
    const limits = [
        ...(unknownFiles.length ? [m.unknownFiles(unknownFiles.map(fileName).join(", "))] : []),
        ...(isOtherBuild && !changes.length && !unknownFiles.length ? [m.hiddenChange] : []),
        ...(until === null ? [] : [m.until(until)]),
    ];
    return limits.map((text) => (
        <p key={text} className="notice">
            {text}
        </p>
    ));
}

interface Props {
    before: Run;
    after: Run;
    /** The runs one can compare with, the newest first. */
    earlier: Run[];
    onBefore: (run: Run) => void;
    onBack: () => void;
}

export function CompareView({ before, after, earlier, onBefore, onBack }: Props) {
    const m = useMessages();
    const comparison = useMemo(() => compareRuns(toCompare(before), toCompare(after)), [before, after]);
    const changed = useMemo(() => changedCalls(comparison, before, after), [comparison, before, after]);
    const { changes, parting, passed, values, until } = comparison;
    const isOtherBuild = before.build.builtAt !== after.build.builtAt || before.build.root !== after.build.root;
    const haveSteps = [before, after].every(({ recording }) => recording.steps.length > 0);
    const describe = (run: Run) => `${m.exactTime(run.at)}, ${run.recording.crash ? m.list.crashed(crashStep(run)?.line ?? null) : m.list.succeeded}`;
    const rows: Array<[string, (run: Run) => ReactNode]> = [
        [m.compare.result, (run) => <Outcome run={run} />],
        [m.result.outputs, ({ recording }) => <Values of={recording.outputs} />],
        ...(after.target.step ? [[m.compare.target, ({ recording }) => <Values of={recording.target} />] as [string, (run: Run) => ReactNode]] : []),
        [m.compare.calls, ({ recording }) => <Calls of={recording.calls} />],
    ];
    return (
        <main className="run compare">
            <section className="panel stack">
                <div className="line spread">
                    <div>
                        <h1>{verdictOf(m.compare, before, after, comparison, changed)}</h1>
                        <p className="hint">
                            {nameOf(after.target)}. {isSameInput(before, after) ? m.compare.sameInputs : m.compare.otherInputs}{" "}
                            {isOtherBuild ? m.compare.builds(m.exactTime(before.build.builtAt), m.exactTime(after.build.builtAt)) : m.compare.sameBuild}
                        </p>
                    </div>
                    <button type="button" className="button" onClick={onBack}>
                        {m.compare.back}
                    </button>
                </div>
                <table className="compared">
                    <thead>
                        <tr>
                            <td />
                            <th scope="col">
                                {earlier.length > 1 ? (
                                    <label className="line">
                                        {m.compare.before}
                                        <select
                                            className="field"
                                            value={before.id}
                                            onChange={({ target }) => {
                                                const chosen = earlier.find(({ id }) => id === Number(target.value));
                                                if (chosen) onBefore(chosen);
                                            }}
                                        >
                                            {earlier.map((run) => (
                                                <option key={run.id} value={run.id}>
                                                    {describe(run)}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                ) : (
                                    `${m.compare.before}, ${m.exactTime(before.at)}`
                                )}
                            </th>
                            <th scope="col">{`${m.compare.after}, ${m.exactTime(after.at)}`}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(([title, cell]) => (
                            <tr key={title}>
                                <th scope="row">{title}</th>
                                <td>{cell(before)}</td>
                                <td>{cell(after)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <Limits comparison={comparison} isOtherBuild={isOtherBuild} />
            </section>
            {changes.length > 0 && (
                <section className="panel stack">
                    <h2>{m.compare.code}</h2>
                    {changes.map(({ file, lines }) => (
                        <div key={file} className="stack tight">
                            <span className="technical">{fileName(file)}</span>
                            <Diff label={fileName(file)} changes={lines} after={after.sources[file]?.lines ?? []} isCode />
                        </div>
                    ))}
                </section>
            )}
            {haveSteps && until === null && (
                <section className="panel stack">
                    <h2>{parting ? m.compare.parting : m.compare.sameWay}</h2>
                    {!parting && passed.before + passed.after > 0 && <p className="hint">{m.compare.passed}</p>}
                    {parting && (
                        <div className="sides">
                            <Exit run={before} of={parting.before} label={m.compare.before} />
                            <Exit run={after} of={parting.after} label={m.compare.after} />
                        </div>
                    )}
                </section>
            )}
            {values.length > 0 && (
                <section className="panel stack">
                    <h2>{m.compare.values}</h2>
                    <table className="compared">
                        <thead>
                            <tr>
                                <th scope="col">{m.compare.variable}</th>
                                <th scope="col">{m.compare.before}</th>
                                <th scope="col">{m.compare.after}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {values.slice(0, MOST_VALUES).map(({ method, name, was, is, types, after: step }) => (
                                <tr key={`${method} ${name}`}>
                                    <th scope="row">
                                        <div className="mono">{name}</div>
                                        <span className="secondary">{m.compare.since(after.recording.steps[step]?.line ?? 0)}</span>
                                    </th>
                                    <td className="mono">{types ? `${was} (${types.before})` : was}</td>
                                    <td className="mono">{types ? `${is} (${types.after})` : is}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {values.length > MOST_VALUES && <p className="hint">{m.compare.more(values.length - MOST_VALUES)}</p>}
                </section>
            )}
            {changed.length > 0 && (
                <section className="panel stack">
                    <h2>{m.compare.otherCalls}</h2>
                    {changed.slice(0, MOST_CALLS).map((pair, index) => (
                        <CallChange key={index} {...pair} />
                    ))}
                    {changed.length > MOST_CALLS && <p className="hint">{m.compare.more(changed.length - MOST_CALLS)}</p>}
                </section>
            )}
        </main>
    );
}
