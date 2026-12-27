/** Two runs next to each other: what came of them, what has changed in the code, and from where on they went different ways. */
import { useMemo, type ReactNode } from "react";
import type { Failure } from "../../app/loadable";
import { isSameInput, isSameStep, type Run } from "../../app/runStore";
import { compareRuns, type ComparedRun, type Comparison } from "../../core/compare";
import { compareTexts } from "../../core/matching";
import { setBy, variablesAt, type Call, type ChangedColumn } from "../../core/recording";
import { nameOf } from "../../core/run";
import { changedCalls, verdictOf, type CallChange } from "../comparison";
import { fileName, firstLine } from "../file";
import { useMessages, type Messages } from "../i18n";
import { Diff } from "./Diff";
import { FailureNote } from "./LoadState";

const MOST_VALUES = 5;
const MOST_CALLS = 5;
/** Of the variables at the place where the runs part. The ones changed last come first. */
const MOST_VARIABLES = 4;

const toCompare = ({ recording, sources, build }: Run): ComparedRun => ({ recording, sources, builtAt: build.builtAt, root: build.root });

const crashStep = ({ recording: { crash, steps } }: Run) => (crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined);

/** The lines of a file as the build has them. Of one that has changed since, nobody knows. */
const codeOf = ({ sources }: Run, file: string): string[] | null => {
    const source = sources[file];
    return source && !source.isNewer ? source.lines : null;
};

const callName = ({ message, table }: Call) => [message, table].filter(Boolean).join(" ");

function Outcome({ run }: { run: Run }) {
    const m = useMessages();
    const { crash } = run.recording;
    const step = crashStep(run);
    if (!crash) return <strong className="mark good">{m.result.success}</strong>;
    return (
        <>
            <strong className="mark bad">{step ? m.result.crashAt(step.line, fileName(step.file)) : m.result.crash}</strong>
            <div>{crash.origin.message}</div>
            {crash.message !== crash.origin.message && (
                <div className="hint">
                    {m.result.reported} {crash.message}
                </div>
            )}
        </>
    );
}

/** With the type where nothing else tells the difference to the other run, such as between 5 and an OptionSetValue of 5. */
function Values({ of, others }: { of: ChangedColumn[]; others: ChangedColumn[] }) {
    const m = useMessages();
    const hasOtherType = ({ name, type, text }: ChangedColumn) => others.some((other) => other.name === name && other.text === text && other.type !== type);
    if (!of.length) return <span className="hint">{m.compare.none}</span>;
    return of.map((each) => (
        <div key={each.name} className="mono">
            {each.name} = {each.text ?? m.step.removed}
            {hasOtherType(each) && ` (${each.type})`}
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
    const { recording } = run;
    const { steps, exceptions } = recording;
    const at = of.step === null ? undefined : steps[of.step];
    const thrown = of.thrown === null ? undefined : exceptions[of.thrown];
    /** Names the file only where it is another one than that of the line above. */
    const tell = (step: number, say: Messages["compare"]["next"]) => {
        const { file = "", line = 0 } = steps[step] ?? {};
        return say(line, file === at?.file ? null : fileName(file), codeOf(run, file)?.[line - 1]?.trim() ?? null);
    };
    const next = (of.step ?? -1) + 1;
    return (
        <section className="value" aria-label={label}>
            <span className="label">{label}</span>
            {of.step !== null && at && (
                <>
                    <span className="mono">{m.compare.at(at.line, fileName(at.file), codeOf(run, at.file)?.[at.line - 1]?.trim() ?? null)}</span>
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
            {/* A method that is called can be done before its caller fails. */}
            {thrown && thrown.step !== null && thrown.step !== of.step && <span className="mono">{tell(thrown.step, m.compare.thrownAt)}</span>}
            <span className="hint">{steps[next] ? tell(next, m.compare.next) : m.compare.end}</span>
        </section>
    );
}

function ChangedCall({ change: { before, after }, places }: { change: CallChange; places: { before: string | null; after: string | null } }) {
    const m = useMessages();
    const call = after ?? before;
    if (!call) return null;
    const isInBoth = before !== null && after !== null;
    const parts = [
        { label: m.code.request, was: before?.request, is: after?.request },
        ...(isInBoth
            ? [
                  { label: m.code.answer, was: before.answer, is: after.answer },
                  { label: m.code.refused, was: before.error, is: after.error },
              ]
            : []),
    ];
    const place = after ? places.after : places.before;
    return (
        <div className="stack tight">
            <div>
                <strong>{callName(call)}</strong>
                {!isInBoth && ` ${after ? m.compare.onlyAfter : m.compare.onlyBefore}`}
                {place && <span className="secondary"> {place}</span>}
            </div>
            {parts
                .filter(({ was, is }) => was !== is)
                .map(({ label, was, is }) => {
                    const lines = is?.split("\n") ?? [];
                    return (
                        <div key={label}>
                            <span className="label">{label}</span>
                            <Diff label={`${callName(call)}: ${label}`} changes={compareTexts(was?.split("\n") ?? [], lines).changes} after={lines} />
                        </div>
                    );
                })}
        </div>
    );
}

/** What the comparison leaves open. */
function Limits({ before, after, comparison, isOtherBuild }: { before: Run; after: Run; comparison: Comparison; isOtherBuild: boolean }) {
    const m = useMessages().compare;
    const { changes, unknownFiles, until, passed, parting } = comparison;
    const both = [before, after];
    const haveSteps = both.every(({ recording }) => recording.steps.length > 0);
    const namesOf = (files: string[]) => [...new Set(files.map(fileName))].join(", ");
    const unseen = both.flatMap((run) => run.recording.steps.map(({ file }) => file).filter((file) => !codeOf(run, file)));
    const limits = [
        !haveSteps && m.noSteps,
        unknownFiles.length > 0 && m.unknownFiles(namesOf(unknownFiles)),
        !isOtherBuild && parting && unseen.length > 0 && m.noCode(namesOf(unseen)),
        haveSteps && isOtherBuild && !changes.length && !unknownFiles.length && m.hiddenChange,
        until !== null && m.until(until, passed.before + passed.after > 0),
        both.some(({ recording }) => recording.valuesUntil !== null) && m.noValues,
        !isSameStep(before, after) && m.otherStep,
    ].filter((text) => typeof text === "string");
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
    /** Why the run after these has no recording. */
    failure: Failure | null;
    onBefore: (run: Run) => void;
    onBack: () => void;
}

export function CompareView({ before, after, earlier, failure, onBefore, onBack }: Props) {
    const m = useMessages();
    const comparison = useMemo(() => compareRuns(toCompare(before), toCompare(after)), [before, after]);
    const changed = useMemo(() => changedCalls(comparison, before, after), [comparison, before, after]);
    const { changes, parting, passed, values, until } = comparison;
    const isOtherBuild = before.build.builtAt !== after.build.builtAt || before.build.root !== after.build.root;
    const haveSteps = [before, after].every(({ recording }) => recording.steps.length > 0);
    const placeOf = ({ recording: { steps } }: Run, step: number | null | undefined) => {
        const at = steps[step ?? -1];
        return at ? m.timeline.line(at.line, fileName(at.file)) : null;
    };
    const sinceOf = (step: number) => {
        const at = after.recording.steps[step];
        return at && <span className="secondary">{m.compare.since(at.line, fileName(at.file))}</span>;
    };
    const describe = (run: Run) => `${m.exactTime(run.at)}, ${run.recording.crash ? m.list.crashed(crashStep(run)?.line ?? null) : m.list.succeeded}`;
    type Row = [string, (run: Run, other: Run) => ReactNode];
    const targetRow: Row = [m.compare.target, (run, other) => <Values of={run.recording.target} others={other.recording.target} />];
    const rows: Row[] = [
        [m.compare.result, (run) => <Outcome run={run} />],
        [m.result.outputs, (run, other) => <Values of={run.recording.outputs} others={other.recording.outputs} />],
        ...(after.target.step ? [targetRow] : []),
        [m.compare.calls, ({ recording }) => <Calls of={recording.calls} />],
    ];
    return (
        <main className="run compare">
            {failure && <FailureNote of={failure} title={m.form.failed} />}
            <section className="panel stack">
                <div className="line spread">
                    <div>
                        <h1>{m.compare[verdictOf(before, after, comparison, changed)]}</h1>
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
                                <td>{cell(before, after)}</td>
                                <td>{cell(after, before)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                <Limits before={before} after={after} comparison={comparison} isOtherBuild={isOtherBuild} />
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
                    <h2>{parting ? m.compare.valuesBefore : m.compare.values}</h2>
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
                                        {sinceOf(step)}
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
                        <ChangedCall
                            key={index}
                            change={pair}
                            places={{ before: placeOf(before, pair.before?.step), after: placeOf(after, pair.after?.step) }}
                        />
                    ))}
                    {changed.length > MOST_CALLS && <p className="hint">{m.compare.more(changed.length - MOST_CALLS)}</p>}
                </section>
            )}
        </main>
    );
}
