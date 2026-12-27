/** A run: how it has ended, and what it did on the way. */
import { useState, type ReactNode } from "react";
import type { Failure } from "../../app/loadable";
import type { Run } from "../../app/runStore";
import { changesTarget } from "../../core/change";
import type { ChangedColumn } from "../../core/recording";
import { nameOf } from "../../core/run";
import type { PluginStep } from "../../core/steps";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { CodeView } from "./CodeView";
import { Icon } from "./Icon";
import { FailureNote } from "./LoadState";
import { Timeline } from "./Timeline";
import { ValuesPanel } from "./ValuesPanel";

function Values({ label, of }: { label: string; of: ChangedColumn[] }) {
    const m = useMessages();
    return (
        <dl className="outputs" aria-label={label}>
            {of.map(({ name, text }) => (
                <div key={name}>
                    <dt>{name}</dt>
                    <dd>{text ?? m.step.removed}</dd>
                </div>
            ))}
        </dl>
    );
}

function TargetChange({ step, target, isReal }: { step: PluginStep; target: ChangedColumn[]; isReal: boolean }) {
    const m = useMessages().step;
    // A real call can be from a time when the step was registered for another stage.
    if (isReal ? !target.length : !changesTarget(step)) return <p className="hint">{m.seeCalls}</p>;
    if (!target.length) return <p className="hint">{m.sameTarget}</p>;
    return (
        <>
            <p className="hint">{m.changedTarget}</p>
            <Values label={m.changedTarget} of={target} />
        </>
    );
}

function Result({ run, earlier, onCompare, onChange }: Omit<Props, "failure" | "caseBox">) {
    const m = useMessages();
    const { recording } = run;
    const { crash, outputs, target, steps } = recording;
    const { step: trigger } = run.target;
    const step = crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined;
    const isKept = run.keep && !crash;
    return (
        <section className="panel result" role="status">
            <span className={crash ? "number bad" : "number done"}>
                <Icon name={crash ? "close" : "check"} size={18} />
            </span>
            <div className="stack tight">
                <h1>{!crash ? m.result.success : step ? m.result.crashAt(step.line, fileName(step.file)) : m.result.crash}</h1>
                {run.call && <p className="hint">{m.capture.with(m.exactTime(run.call.at))}</p>}
                {crash && (
                    <p>
                        {crash.origin.message} <span className="technical">{crash.origin.type}</span>
                    </p>
                )}
                {crash && crash.origin.message !== crash.message && (
                    <p className="hint">
                        {m.result.reported} {crash.message}
                    </p>
                )}
                {!crash && trigger && <TargetChange step={trigger} target={target} isReal={Boolean(run.call)} />}
                {!crash && outputs.length > 0 && <Values label={m.result.outputs} of={outputs} />}
                {!crash && !outputs.length && !trigger && <p className="hint">{m.result.noOutputs}</p>}
            </div>
            <span className="pill">{m.ms(recording.durationMs)}</span>
            <span className={isKept ? "pill warn" : "pill good"}>
                <Icon name={isKept ? "save" : "undo"} size={13} />
                {isKept ? m.result.kept : m.result.rolledBack}
            </span>
            {earlier && (
                <button type="button" className="button" onClick={() => onCompare(earlier)}>
                    {m.compare.open}
                </button>
            )}
            <button type="button" className="button" onClick={onChange}>
                {m.result.change}
            </button>
        </section>
    );
}

interface Props {
    run: Run;
    /** Why the run after this one has no recording. */
    failure: Failure | null;
    /** The one to compare it with. */
    earlier: Run | null;
    /** Its test case, or a way to make one of it. */
    caseBox: ReactNode;
    onCompare: (earlier: Run) => void;
    onChange: () => void;
}

export function RunView({ run, failure, caseBox, ...actions }: Props) {
    const m = useMessages();
    const { recording } = run;
    const { steps, crash } = recording;
    const [view, setView] = useState<"code" | "timeline">(steps.length ? "code" : "timeline");
    const [step, setStep] = useState(() => {
        // The first line that does something, and neither the constructor nor the base class that most projects have in front of their own code.
        const first = steps.findIndex(
            ({ method, file, line }) =>
                method.startsWith(`${nameOf(run.target)}.`) && !method.endsWith(".ctor") && run.sources[file]?.lines[line - 1]?.trim() !== "{",
        );
        return crash?.origin.step ?? Math.max(first, 0);
    });
    const segment = (each: "code" | "timeline") => (
        <button type="button" aria-pressed={view === each} disabled={each === "code" && !steps.length} onClick={() => setView(each)}>
            {m.result[each]}
        </button>
    );
    return (
        <>
            <main className="run">
                {failure && <FailureNote of={failure} title={m.form.failed} />}
                <Result run={run} {...actions} />
                {caseBox}
                <section className="panel recording">
                    <div className="segments" role="group" aria-label={m.result.view}>
                        {segment("code")}
                        {segment("timeline")}
                    </div>
                    {!steps.length && <p className="notice">{run.build.pdb ? m.result.noLines : m.result.noSteps}</p>}
                    {recording.skipped > 0 && <p className="notice">{m.result.skipped(recording.skipped)}</p>}
                    {recording.valuesUntil !== null && <p className="notice">{m.result.noValues(recording.valuesUntil + 1)}</p>}
                    {view === "code" ? (
                        <CodeView run={run} step={step} onStep={setStep} />
                    ) : (
                        <Timeline
                            run={run}
                            onStep={(number) => {
                                setStep(number);
                                setView("code");
                            }}
                        />
                    )}
                </section>
            </main>
            {view === "code" && steps.length > 0 && <ValuesPanel recording={recording} step={step} />}
        </>
    );
}
