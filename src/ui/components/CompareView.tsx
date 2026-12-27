/** Two runs next to each other: what came of them, what has changed in the code, and from where on they went different ways. */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import type { Failure } from "../../app/loadable";
import { isSameInput, isSameStep, type Run } from "../../app/runStore";
import { changesTarget } from "../../core/change";
import { compareRuns, type ComparedRun, type Comparison } from "../../core/compare";
import { compareTexts, isSameText } from "../../core/matching";
import { setBy, variablesAt, type Call, type ChangedColumn } from "../../core/recording";
import { nameOf } from "../../core/run";
import { changedCalls, verdictOf, type CallChange } from "../comparison";
import { fileName, firstLine } from "../file";
import { useMessages, type Messages } from "../i18n";
import { Diff } from "./Diff";
import { FailureNote } from "./LoadState";

const CUT = /…$/m;

const MOST_VALUES = 5;
const MOST_CALLS = 5;
/** Of the variables at the place where the runs part. The ones changed last come first. */
const MOST_VARIABLES = 4;

const toCompare = ({ recording, sources, build }: Run): ComparedRun => ({ recording, sources, builtAt: build.builtAt, root: build.root });

/** Each name once, with how often it is there. */
function counted(names: string[]): string[] {
    const counts = new Map<string, number>();
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts].map(([name, count]) => (count > 1 ? `${count} × ${name}` : name));
}

const crashStep = ({ recording: { crash, steps } }: Run) => (crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined);

/** The lines of a file as the build has them. Of one that has changed since, nobody knows. */
const codeOf = ({ sources }: Run, file: string): string[] | null => {
    const source = sources[file];
    return source && !source.isNewer ? source.lines : null;
};

const callName = ({ message, table }: Call) => [message, table].filter(Boolean).join(" ");

function Outcome({ run, plain }: { run: Run; plain: (text: string) => string }) {
    const m = useMessages();
    const { crash } = run.recording;
    const step = crashStep(run);
    if (!crash)
        return (
            <>
                <strong className="mark good">{m.result.success}</strong>
                {run.keep && <div className="hint">{m.result.kept}</div>}
            </>
        );
    return (
        <>
            <strong className="mark bad">{step ? m.result.crashAt(step.line, fileName(step.file)) : m.result.crash}</strong>
            <div>
                {plain(crash.origin.message)} <span className="technical">{crash.origin.type}</span>
            </div>
            {crash.message !== crash.origin.message && (
                <div className="hint">
                    {m.result.reported} {plain(crash.message)}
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

/** Each kind of call with how often it was made or refused. */
function Calls({ of }: { of: Call[] }) {
    const m = useMessages();
    if (!of.length) return <span className="hint">{m.compare.none}</span>;
    return counted(of.map((call) => (call.error === null ? callName(call) : `${callName(call)} (${m.code.refused})`))).map((text) => (
        <div key={text}>{text}</div>
    ));
}

/** Where one of the runs left the common way. */
function Exit({ run, of, plain, label }: { run: Run; of: NonNullable<Comparison["parting"]>["before"]; plain: (text: string) => string; label: string }) {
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
    const variables = of.step === null ? [] : variablesAt(recording, of.step);
    return (
        <section className="value" aria-label={label}>
            <span className="label">{label}</span>
            {of.step !== null && at && (
                <>
                    <span className="mono">{m.compare.at(at.line, fileName(at.file), codeOf(run, at.file)?.[at.line - 1]?.trim() ?? null)}</span>
                    {variables.slice(0, MOST_VARIABLES).map(({ name, text }) => (
                        <span key={name} className="mono hint">
                            {name} = {plain(firstLine(text))}
                        </span>
                    ))}
                    <More names={variables.slice(MOST_VARIABLES).map(({ name }) => name)} />
                    {setBy(recording, of.step).map(({ name, text }) => (
                        <strong key={name} className="mono mark good">
                            {name} = {plain(firstLine(text))}
                        </strong>
                    ))}
                </>
            )}
            {thrown && (
                <strong className="mark bad">
                    {thrown.type}: {plain(thrown.message)}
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
        { label: m.code.answer, was: before?.answer, is: after?.answer },
        { label: m.code.refused, was: before?.error, is: after?.error },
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
                .filter(({ was, is }) => !isSameText(was ?? null, is ?? null))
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

/** What a list has left out. */
function More({ names }: { names: string[] }) {
    const m = useMessages().compare;
    return names.length > 0 && <span className="hint">{m.more(names.length, counted(names))}</span>;
}

/** The recording ends a long text or list with "…". */
const hasCutTexts = ({ outputs, target, calls, crash }: Run["recording"]): boolean =>
    [
        ...[...outputs, ...target].map(({ text }) => text),
        ...calls.flatMap(({ request, answer, error }) => [request, answer, error]),
        crash?.origin.message,
        crash?.message,
    ].some((text) => text && CUT.test(text));

/** What the comparison leaves open. */
function Limits({ before, after, comparison }: { before: Run; after: Run; comparison: Comparison }) {
    const m = useMessages().compare;
    const { changes, unknownFiles, isByNumbers, until, passed, parting, haveSteps, isOtherBuild } = comparison;
    const both = [before, after];
    const namesOf = (files: string[]) => [...new Set(files.map(fileName))].join(", ");
    const unseen = both.flatMap((run) => run.recording.steps.map(({ file }) => file).filter((file) => !codeOf(run, file)));
    const limits = [
        !haveSteps &&
            m.noSteps(
                both.some(({ build }) => !build.pdb),
                isOtherBuild,
            ),
        unknownFiles.length > 0 && m.unknownFiles(namesOf(unknownFiles), isByNumbers),
        !isOtherBuild && parting && unseen.length > 0 && m.noCode(namesOf(unseen)),
        haveSteps && isOtherBuild && !changes.length && !unknownFiles.length && m.hiddenChange,
        until !== null && until <= passed.before && m.noWay,
        until !== null && until > passed.before && m.until(until, passed.before + passed.after > 0, isByNumbers),
        both.some(({ recording }) => hasCutTexts(recording)) && m.cut,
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
    const title = useRef<HTMLHeadingElement>(null);
    // The button that has opened this is gone.
    useEffect(() => title.current?.focus(), []);
    const comparison = useMemo(() => compareRuns(toCompare(before), toCompare(after), m.compare.newRecord), [before, after, m]);
    const changed = useMemo(() => changedCalls(comparison, before, after), [comparison, before, after]);
    const { changes, isByNumbers, parting, passed, values, until, plain, haveSteps, isOtherBuild } = comparison;
    const plainOf = (run: Run) => (run === before ? plain.before : plain.after);
    /** With one name for new records that belong together. */
    const shown = (run: Run, of: ChangedColumn[]) => of.map((each) => ({ ...each, text: each.text && plainOf(run)(each.text) }));
    const placeOf = ({ recording: { steps } }: Run, step: number | null | undefined) => {
        const at = steps[step ?? -1];
        return at ? m.timeline.line(at.line, fileName(at.file)) : null;
    };
    const sinceOf = (step: number) => {
        const at = after.recording.steps[step];
        return at && <span className="secondary">{m.compare.since(at.line, fileName(at.file))}</span>;
    };
    const titleOf = ({ before: was, after: is }: CallChange) =>
        [is ? callName(is) : was && callName(was), !was && m.compare.onlyAfter, !is && m.compare.onlyBefore].filter(Boolean).join(" ");
    const describe = (run: Run) => `${m.exactTime(run.at)}, ${run.recording.crash ? m.list.crashed(crashStep(run)?.line ?? null) : m.list.succeeded(run.keep)}`;
    type Row = [string, (run: Run, other: Run) => ReactNode];
    const targetRow: Row = [m.compare.target, (run, other) => <Values of={shown(run, run.recording.target)} others={shown(other, other.recording.target)} />];
    const rows: Row[] = [
        [m.compare.result, (run) => <Outcome run={run} plain={plainOf(run)} />],
        [m.result.outputs, (run, other) => <Values of={shown(run, run.recording.outputs)} others={shown(other, other.recording.outputs)} />],
        ...([before, after].some(({ target }) => target.step && changesTarget(target.step)) ? [targetRow] : []),
        [m.compare.calls, ({ recording }) => <Calls of={recording.calls} />],
    ];
    return (
        <main className="run compare">
            {failure && <FailureNote of={failure} title={m.form.failed} />}
            <section className="panel stack">
                <div className="line spread">
                    <div>
                        <h1 ref={title} tabIndex={-1}>
                            {m.compare[verdictOf(before, after, comparison, changed)]}
                        </h1>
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
                <Limits before={before} after={after} comparison={comparison} />
            </section>
            {changes.length > 0 && (
                <section className="panel stack">
                    <h2>{m.compare.code}</h2>
                    <p className="hint">{m.compare.onlyVisited}</p>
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
                    <h2>{isByNumbers ? (parting ? m.compare.partingByNumbers : m.compare.sameNumbers) : parting ? m.compare.parting : m.compare.sameWay}</h2>
                    {!parting && passed.before + passed.after > 0 && <p className="hint">{m.compare.passed}</p>}
                    {parting && (
                        <div className="sides">
                            <Exit run={before} of={parting.before} plain={plain.before} label={m.compare.before} />
                            <Exit run={after} of={parting.after} plain={plain.after} label={m.compare.after} />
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
                                    <td className="mono">
                                        {plain.before(was)}
                                        {types && ` (${types.before})`}
                                    </td>
                                    <td className="mono">
                                        {plain.after(is)}
                                        {types && ` (${types.after})`}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <More names={values.slice(MOST_VALUES).map(({ name }) => name)} />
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
                    <More names={changed.slice(MOST_CALLS).map(titleOf)} />
                </section>
            )}
        </main>
    );
}
