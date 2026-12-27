/** What is known at a step: the variables, and what the line asked of the environment. */
import { useMemo, type ReactNode } from "react";
import { variablesAt, type Call, type Recording } from "../../core/recording";
import { useMessages } from "../i18n";

export function CallDetails({ call }: { call: Call }) {
    const m = useMessages();
    const { request, answer, error, durationMs } = call;
    return (
        <div className="stack tight">
            <div className="line spread">
                <strong>{[call.message, call.table].filter(Boolean).join(" ")}</strong>
                <span className="secondary">{m.ms(durationMs)}</span>
            </div>
            <span className="label">{m.code.request}</span>
            <pre>{request}</pre>
            <span className="label">{error === null ? m.code.answer : m.code.refused}</span>
            <pre className={error === null ? undefined : "bad"}>{error ?? (answer || m.code.noAnswer)}</pre>
        </div>
    );
}

export function ValuesPanel({ recording, step, children }: { recording: Recording; step: number; children?: ReactNode }) {
    const m = useMessages().code;
    const variables = useMemo(() => variablesAt(recording, step), [recording, step]);
    const now = recording.steps[step];
    if (!now) return null;
    const calls = recording.calls.filter((call) => call.step === step);
    const traces = recording.traces.filter((trace) => trace.step === step);
    const exceptions = recording.exceptions.filter((thrown) => thrown.step === step);
    return (
        <aside className="panel values" aria-label={m.values(now.line)}>
            {children}
            {(exceptions.length > 0 || calls.length > 0 || traces.length > 0) && (
                <section className="stack">
                    <h2>{m.here}</h2>
                    {exceptions.map(({ type, message }, index) => (
                        <div key={index} className="value bad">
                            <strong>{type}</strong>
                            <span className="text">{message}</span>
                        </div>
                    ))}
                    {traces.map(({ text }, index) => (
                        <div key={index} className="value">
                            <span className="label">{m.trace}</span>
                            <span className="text">{text}</span>
                        </div>
                    ))}
                    {calls.map((call, index) => (
                        <CallDetails key={index} call={call} />
                    ))}
                </section>
            )}
            <section className="stack">
                <div>
                    <h2>{m.values(now.line)}</h2>
                    <p className="secondary">{variables.length ? m.valuesHint : m.noVariables}</p>
                </div>
                <dl className="stack tight">
                    {variables.map(({ name, type, text, isNew }) => (
                        <div key={name} className={isNew ? "value new" : "value"}>
                            <dt className="line spread">
                                <span className="name">{name}</span>
                                <span className="secondary">{type}</span>
                            </dt>
                            <dd className="text">{text}</dd>
                        </div>
                    ))}
                </dl>
            </section>
        </aside>
    );
}
