/** Below the code: what came of a run, and what is known at the line in view. */
import { useMemo, useState, type ReactNode } from "react";
import type { Run } from "../../app/runStore";
import { changesTarget } from "../../core/change";
import type { TypedInput } from "../../core/inputs";
import { inBrief, saysNothing } from "../../core/lineNotes";
import { variablesAfter, variablesAt, type Call, type Recording } from "../../core/recording";
import { useMessages } from "../i18n";
import { OpenRecord, type OpenRecordPage } from "./OpenRecord";

/** So that a loop with thousands of calls does not slow the window down. */
const MOST_ROWS = 200;

const nameOf = ({ message, table }: Call) => [message, table].filter(Boolean).join(" ");

/** Whether a call does more than read. */
const isWrite = ({ message, error }: Call) => error === null && !/^(?:Retrieve|WhoAmI)/.test(message);

function Fact({ name, note, isNew, children }: { name: ReactNode; note?: ReactNode; isNew?: boolean; children: ReactNode }) {
    return (
        <div className={isNew ? "fact new" : "fact"}>
            <dt>{name}</dt>
            <dd className="text">{children}</dd>
            {note && <dd className="secondary">{note}</dd>}
        </div>
    );
}

/** A record the code has created and that is still there. */
const newRecord = ({ message, table, answer }: Call) =>
    message === "Create" && table && /^[\da-f-]{36}$/i.test(answer ?? "") ? { table, id: answer ?? "" } : null;

const NewRecord = ({ of, onOpen }: { of: ReturnType<typeof newRecord>; onOpen: OpenRecordPage }) =>
    of && (
        <div className="line wrap">
            <OpenRecord {...of} onOpen={onOpen} />
        </div>
    );

function Changes({ run, onStep, onOpenRecord }: { run: Run; onStep: (step: number) => void; onOpenRecord: OpenRecordPage }) {
    const m = useMessages();
    const { recording, target, inputs, call, keep } = run;
    const { crash, outputs, calls } = recording;
    if (crash) return <p className="hint">{m.details.failed}</p>;
    // A real call can be from a time when the step was registered for another stage.
    const changed = target.step && (changesTarget(target.step) || call) ? recording.target : [];
    const writes = calls.filter(isWrite);
    /** What the user has entered, and the plug-in could change. */
    const given = target.step && changesTarget(target.step) && !call ? inputs : [];
    const entered = ({ type, value, recordName }: TypedInput) => (type === "String" ? `"${value}"` : (recordName ?? value));
    const before = (name: string) => {
        const input = given.find((each) => each.name === name);
        return input?.value == null ? "" : `${entered(input)} → `;
    };
    if (!changed.length && !outputs.length && !writes.length) return <p className="hint">{m.details.nothing}</p>;
    return (
        <dl>
            {changed.map(({ name, text }) => (
                <Fact key={name} name={name} note={m.details.inTarget}>
                    {before(name)}
                    {text ?? m.step.removed}
                </Fact>
            ))}
            {given
                .filter(({ name }) => !changed.some((each) => each.name === name))
                .map((input) => (
                    <Fact key={input.name} name={input.name} note={m.details.unchanged}>
                        {input.value === null ? m.step.emptied : entered(input)}
                    </Fact>
                ))}
            {outputs.map(({ name, text }) => (
                <Fact key={name} name={name} note={m.details.output}>
                    {text}
                </Fact>
            ))}
            {writes.slice(0, MOST_ROWS).map((call, index) => (
                <Fact
                    key={index}
                    name={nameOf(call)}
                    note={
                        call.step !== null && (
                            <button type="button" className="link" onClick={() => onStep(call.step ?? 0)}>
                                {m.details.line(recording.steps[call.step]?.line ?? 0)}
                            </button>
                        )
                    }
                >
                    {inBrief(call.request)}
                    {keep && <NewRecord of={newRecord(call)} onOpen={onOpenRecord} />}
                </Fact>
            ))}
        </dl>
    );
}

function Variables({ recording, step, isBefore }: { recording: Recording; step: number; isBefore: boolean }) {
    const m = useMessages().details;
    const variables = useMemo(
        () => (isBefore ? variablesAt : variablesAfter)(recording, step).filter((variable) => !saysNothing(variable)),
        [recording, step, isBefore],
    );
    if (!variables.length) return <p className="hint">{m.noVariables}</p>;
    return (
        <dl>
            {variables.map(({ name, type, text, isNew }) => (
                <Fact key={name} name={name} note={type} isNew={isNew}>
                    {text}
                </Fact>
            ))}
        </dl>
    );
}

interface EventProps {
    recording: Recording;
    step: number | null;
    onStep: (step: number) => void;
}

function LineLink({ recording, of, onStep }: { recording: Recording; of: number | null; onStep: (step: number) => void }) {
    const m = useMessages().details;
    const at = of === null ? undefined : recording.steps[of];
    return (
        at && (
            <button type="button" className="link" onClick={() => onStep(of ?? 0)}>
                {m.line(at.line)}
            </button>
        )
    );
}

function Calls({ recording, step, onStep }: EventProps) {
    const m = useMessages();
    const { calls } = recording;
    const [isWhole, setWhole] = useState(false);
    if (!calls.length) return <p className="hint">{m.details.noCalls}</p>;
    return (
        <>
            {(isWhole ? calls : calls.slice(0, MOST_ROWS)).map((call, index) => (
                <details key={index} className={call.step !== null && call.step === step ? "call new" : "call"}>
                    <summary>
                        <span className={call.error === null ? "name" : "name bad"}>{nameOf(call)}</span>
                        <span className={call.error === null ? "brief" : "brief bad"}>
                            {call.error === null ? inBrief(call.answer ?? "") || m.code.noAnswer : `${m.code.refused}: ${call.error}`}
                        </span>
                        <span className="secondary">{m.ms(call.durationMs)}</span>
                    </summary>
                    <LineLink recording={recording} of={call.step} onStep={onStep} />
                    <span className="label">{m.code.request}</span>
                    <pre>{call.request}</pre>
                    <span className="label">{call.error === null ? m.code.answer : m.code.refused}</span>
                    <pre className={call.error === null ? undefined : "bad"}>{call.error ?? (call.answer || m.code.noAnswer)}</pre>
                </details>
            ))}
            {!isWhole && calls.length > MOST_ROWS && (
                <button type="button" className="button" onClick={() => setWhole(true)}>
                    {m.details.showAll(calls.length)}
                </button>
            )}
        </>
    );
}

function Traces({ recording, step, onStep }: EventProps) {
    const m = useMessages();
    const { traces } = recording;
    if (!traces.length) return <p className="hint">{m.details.noTraces}</p>;
    return (
        <>
            <dl>
                {traces.slice(0, MOST_ROWS).map((trace, index) => (
                    <Fact
                        key={index}
                        name={<LineLink recording={recording} of={trace.step} onStep={onStep} />}
                        isNew={trace.step !== null && trace.step === step}
                    >
                        {trace.text}
                    </Fact>
                ))}
            </dl>
            {traces.length > MOST_ROWS && <p className="hint">{m.details.more(traces.length - MOST_ROWS)}</p>}
        </>
    );
}

export type Tab = "changes" | "variables" | "calls" | "traces";

interface Props extends EventProps {
    /** Null while it is still on its way. */
    run: Run | null;
    /** Whether the line in view is still to come. */
    isBefore: boolean;
    tab: Tab;
    onTab: (tab: Tab) => void;
    onOpenRecord: OpenRecordPage;
}

export function Details({ run, recording, step, isBefore, tab, onTab, onStep, onOpenRecord }: Props) {
    const m = useMessages().details;
    const counts: Partial<Record<Tab, number>> = { calls: recording.calls.length, traces: recording.traces.length };
    const tabs: Tab[] = [...(run ? ["changes" as const] : []), "variables", "calls", "traces"];
    const line = step === null ? undefined : recording.steps[step]?.line;
    return (
        <section className="below" aria-label={m.title}>
            <div className="tabs" role="group" aria-label={m.show}>
                {tabs.map((each) => (
                    <button key={each} type="button" aria-pressed={each === tab} onClick={() => onTab(each)}>
                        {m.tabs[each]}
                        {counts[each] !== undefined && <span className="secondary"> {counts[each]}</span>}
                    </button>
                ))}
                {tab === "variables" && line !== undefined && <span className="secondary state">{isBefore ? m.before(line) : m.after(line)}</span>}
            </div>
            <div className="detail" role="group" aria-label={m.tabs[tab]}>
                {tab === "changes" && run && <Changes run={run} onStep={onStep} onOpenRecord={onOpenRecord} />}
                {tab === "variables" &&
                    (step === null ? <p className="hint">{m.noVariables}</p> : <Variables recording={recording} step={step} isBefore={isBefore} />)}
                {tab === "calls" && <Calls recording={recording} step={step} onStep={onStep} />}
                {tab === "traces" && <Traces recording={recording} step={step} onStep={onStep} />}
            </div>
        </section>
    );
}
