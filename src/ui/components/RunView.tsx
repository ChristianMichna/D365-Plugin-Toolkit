/** A run: how it has ended, and what it did on the way. */
import { useState } from "react";
import type { Failure } from "../../app/loadable";
import type { Run } from "../../app/runStore";
import { nameOf } from "../../core/run";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { CodeView } from "./CodeView";
import { Icon } from "./Icon";
import { FailureNote } from "./LoadState";
import { Timeline } from "./Timeline";
import { ValuesPanel } from "./ValuesPanel";

function Result({ run, onChange }: { run: Run; onChange: () => void }) {
    const m = useMessages();
    const { recording } = run;
    const { crash, outputs, steps } = recording;
    const step = crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined;
    const isKept = run.keep && !crash;
    return (
        <section className="panel result" role="status">
            <span className={crash ? "number bad" : "number done"}>
                <Icon name={crash ? "close" : "check"} size={18} />
            </span>
            <div className="stack tight">
                <h1>{!crash ? m.result.success : step ? m.result.crashAt(step.line, fileName(step.file)) : m.result.crash}</h1>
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
                {!crash &&
                    (outputs.length ? (
                        <dl className="outputs" aria-label={m.result.outputs}>
                            {outputs.map(({ name, text }) => (
                                <div key={name}>
                                    <dt>{name}</dt>
                                    <dd>{text}</dd>
                                </div>
                            ))}
                        </dl>
                    ) : (
                        <p className="hint">{m.result.noOutputs}</p>
                    ))}
            </div>
            <span className="pill">{m.ms(recording.durationMs)}</span>
            <span className={isKept ? "pill warn" : "pill good"}>
                <Icon name={isKept ? "save" : "undo"} size={13} />
                {isKept ? m.result.kept : m.result.rolledBack}
            </span>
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
    onChange: () => void;
}

export function RunView({ run, failure, onChange }: Props) {
    const m = useMessages();
    const { recording } = run;
    const { steps, crash } = recording;
    const [view, setView] = useState<"code" | "timeline">(steps.length ? "code" : "timeline");
    const [step, setStep] = useState(() => {
        // The first line that does something, and not in the base class that most projects have in front of their own code.
        const first = steps.findIndex(
            ({ method, file, line }) => method.startsWith(`${nameOf(run.target)}.`) && run.sources[file]?.lines[line - 1]?.trim() !== "{",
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
                <Result run={run} onChange={onChange} />
                <section className="panel recording">
                    <div className="segments" role="group" aria-label={m.result.view}>
                        {segment("code")}
                        {segment("timeline")}
                    </div>
                    {!steps.length && <p className="notice">{m.result.noSteps}</p>}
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
