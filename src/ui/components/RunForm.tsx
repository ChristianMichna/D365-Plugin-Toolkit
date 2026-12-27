/** Asks for the inputs of a class and starts it. */
import { useId, useState, type ComponentProps } from "react";
import type { CaptureState } from "../../app/captureStore";
import type { DebugState } from "../../app/debugStore";
import type { Order, RunState } from "../../app/runStore";
import type { RealCall } from "../../core/capture";
import type { Field } from "../../core/customApis";
import { isChangeStep, isForEveryTable, listensTo } from "../../core/change";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import { nameOf, prepare, type Target } from "../../core/run";
import type { Draft } from "../draft";
import { useMessages } from "../i18n";
import { CallPicker } from "./CallPicker";
import { ChangeFields } from "./ChangeFields";
import { Breakpoints, DebugButton } from "./Breakpoints";
import { Icon } from "./Icon";
import { InputField, OwnInputs, ProblemNote } from "./InputFields";
import { FailureNote } from "./LoadState";
import type { OpenRecordPage } from "./OpenRecord";
import { TriggerFields } from "./TriggerFields";

interface Props {
    target: Target;
    environment: string;
    draft: Draft;
    onDraft: (draft: Draft) => void;
    client: DataverseClient;
    columns: ComponentProps<typeof ChangeFields>["columns"];
    values: ComponentProps<typeof ChangeFields>["values"];
    onOpenRecord: OpenRecordPage;
    runs: RunState;
    debug: DebugState;
    onDebug: (order: Order) => void;
    capture: CaptureState;
    /** The real call that is chosen. */
    call: RealCall | null;
}

interface ApiInputProps {
    client: DataverseClient;
    field: Field;
    input: TypedInput;
    place: string;
    problems: Record<string, InputProblem>;
    onChange: (input: TypedInput) => void;
}

function ApiInput({ field, place, problems, ...props }: ApiInputProps) {
    const m = useMessages();
    const id = useId();
    return (
        <div className="stack tight">
            <span>
                <strong>{field.name}</strong>{" "}
                <span className="hint">
                    {field.label !== field.name && `${field.label}, `}
                    {m.types[field.type]}
                    {field.table && ` (${field.table})`}, {field.isOptional ? m.form.optional : m.form.required}
                </span>
            </span>
            <InputField {...props} label={field.name} place={place} problems={problems} isTableFixed={field.table !== null} describedBy={id} />
            <ProblemNote id={id} of={problems[place]} />
        </div>
    );
}

export function RunForm({ target, environment, draft, onDraft, client, columns: known, values, onOpenRecord, runs, debug, onDebug, capture, call }: Props) {
    const m = useMessages();
    /** The user has tried to start, so that problems show from now on. */
    const [isChecked, setChecked] = useState(false);
    const [isConfirmed, setConfirmed] = useState(false);
    const { api, step } = target;
    const { inputs, record, isReal, keep } = draft;
    const prepared = prepare(target, inputs, record?.id ?? null);
    /** No Custom API and no step calls the class, so the user says what it is for. */
    const isFree = !api && (!step || step.id === null);
    /** The tool does not know what to run. */
    const isOpen = isReal ? !call : !isFree && step !== null && isForEveryTable(step);
    const columns = inputs.flatMap(({ name }) => (name ? [name] : []));
    const isWrong = !isReal && Object.keys(prepared.problems).length > 0;
    const problems = isChecked ? prepared.problems : {};
    const change = (changed: TypedInput[]) => onDraft({ ...draft, inputs: changed });
    const isRunning = runs.current !== null;
    const choice = (isKeep: boolean) => (
        <button
            type="button"
            className="choice"
            aria-pressed={keep === isKeep}
            onClick={() => {
                onDraft({ ...draft, keep: isKeep });
                setConfirmed(false);
            }}
        >
            <Icon name={isKeep ? "save" : "undo"} size={18} />
            <span>
                <strong>{isKeep ? m.form.keep : m.form.trial}</strong>
                <span className="hint">{isKeep ? m.form.keepHint : m.form.trialHint}</span>
            </span>
        </button>
    );
    const origin = (real: boolean) => (
        <button type="button" className="choice" aria-pressed={isReal === real} onClick={() => onDraft({ ...draft, isReal: real })}>
            <span>
                <strong>{real ? m.capture.real : m.capture.own}</strong>
                <span className="hint">{real ? m.capture.realHint : m.capture.ownHint}</span>
            </span>
        </button>
    );
    return (
        <form
            className="panel form"
            onSubmit={(event) => {
                event.preventDefault();
                setChecked(true);
                if (isWrong || isRunning || isOpen) return;
                // For this one run only.
                setConfirmed(false);
                void runs.start({ target, inputs, record, call, keep });
            }}
        >
            <div>
                <h1>{m.form.title(nameOf(target))}</h1>
                <p className="hint">
                    {isFree
                        ? m.trigger.about(environment)
                        : step
                          ? `${m.step.on(step.message, step.table)}, ${m.step.when[step.stage]}, ${step.isAsync ? m.step.later : m.step.atOnce}`
                          : api && `${m.form.fromApi(api.name)}${api.fields.length ? "" : ` ${m.form.noInputs}`}`}
                </p>
            </div>
            {isFree && <TriggerFields client={client} draft={draft} isTableMissing={problems.table === "trigger"} onDraft={onDraft} />}
            {step && !isFree && (
                <section className="part" role="group" aria-label={m.capture.origin}>
                    <h2>{m.capture.origin}</h2>
                    <div className="choices">
                        {origin(false)}
                        {origin(true)}
                    </div>
                </section>
            )}
            {!isReal && isOpen && <p className="notice">{m.step.everyTable}</p>}
            {step && !step.isActive && <p className="notice">{isReal ? m.capture.isOff : m.step.isOff}</p>}
            {step && isReal ? (
                <CallPicker step={step} environment={environment} capture={capture} call={call} onCall={(chosen) => onDraft({ ...draft, call: chosen })} />
            ) : isChangeStep(step) ? (
                <ChangeFields
                    client={client}
                    step={step}
                    draft={draft}
                    problems={problems}
                    columns={known}
                    values={values}
                    onDraft={onDraft}
                    onOpenRecord={onOpenRecord}
                />
            ) : api ? (
                inputs.map((input, index) => {
                    const field = api.fields.find(({ name }) => name === input.name);
                    return (
                        field && (
                            <ApiInput
                                key={field.name}
                                client={client}
                                field={field}
                                input={input}
                                place={String(index)}
                                problems={problems}
                                onChange={(changed) => change(inputs.with(index, changed))}
                            />
                        )
                    );
                })
            ) : isOpen || (isFree && step) ? null : (
                <section className="part">
                    <h2>{m.form.inputs}</h2>
                    {isFree && <p className="hint">{m.form.own}</p>}
                    <OwnInputs client={client} inputs={inputs} add={m.form.addInput} problems={problems} onChange={change} />
                </section>
            )}
            {!isReal && isChangeStep(step) && columns.length > 0 && !listensTo(step, columns) && (
                <p className="notice">{m.step.notCalled(step.filter.join(", "))}</p>
            )}
            {!step && (
                <section className={api ? "stack tight" : "part"} role="group" aria-label={m.form.data}>
                    <h2>{m.form.data}</h2>
                    <div className="choices">
                        {choice(false)}
                        {choice(true)}
                    </div>
                    {keep && (
                        <label className="confirm">
                            <input type="checkbox" checked={isConfirmed} onChange={({ target }) => setConfirmed(target.checked)} />
                            {m.form.confirmKeep(environment)}
                        </label>
                    )}
                </section>
            )}
            <div className="foot">
                {runs.failure && <FailureNote of={runs.failure} title={m.form.failed} />}
                {runs.failure?.mayHaveWritten && <p className="problem">{m.form.mayHaveWritten}</p>}
                {isChecked && isWrong && <p className="problem">{m.form.checkInputs}</p>}
                <div className="line">
                    <button type="submit" className="button primary large" disabled={isRunning || isOpen || (keep && !isConfirmed)}>
                        <Icon name="play" />
                        {isRunning ? m.form.running : keep ? m.form.startKeep : m.form.startTrial}
                    </button>
                    {!keep && (
                        <DebugButton
                            debug={debug}
                            isDisabled={isOpen}
                            onClick={() => {
                                setChecked(true);
                                if (!isWrong) onDebug({ target, inputs, record, call, keep: false });
                            }}
                        />
                    )}
                </div>
                {!keep && (
                    <div className="stack tight">
                        <p className="hint">{m.debug.about(environment)}</p>
                        <Breakpoints debug={debug} />
                    </div>
                )}
            </div>
        </form>
    );
}
