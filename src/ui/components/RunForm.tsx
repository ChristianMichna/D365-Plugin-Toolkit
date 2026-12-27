/** Asks for the inputs of a class and starts it. */
import { useId, useState } from "react";
import type { RunState } from "../../app/runStore";
import type { Field } from "../../core/customApis";
import { isChangeStep, isForEveryTable, listensTo } from "../../core/change";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import { nameOf, prepare, type Target } from "../../core/run";
import type { Draft } from "../draft";
import { useMessages } from "../i18n";
import { ChangeFields } from "./ChangeFields";
import { Icon } from "./Icon";
import { InputField, OwnInputs, ProblemNote } from "./InputFields";
import { FailureNote } from "./LoadState";

interface Props {
    target: Target;
    environment: string;
    draft: Draft;
    onDraft: (draft: Draft) => void;
    client: DataverseClient;
    runs: RunState;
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

export function RunForm({ target, environment, draft, onDraft, client, runs }: Props) {
    const m = useMessages();
    /** The user has tried to start, so that problems show from now on. */
    const [isChecked, setChecked] = useState(false);
    const [isConfirmed, setConfirmed] = useState(false);
    const { api, step } = target;
    const { inputs, record, keep } = draft;
    const prepared = prepare(target, inputs, record?.id ?? null);
    const isForEvery = step !== null && isForEveryTable(step);
    const columns = inputs.flatMap(({ name }) => (name ? [name] : []));
    const isWrong = Object.keys(prepared.problems).length > 0;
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
    return (
        <form
            className="panel form"
            onSubmit={(event) => {
                event.preventDefault();
                setChecked(true);
                if (isWrong || isRunning || isForEvery) return;
                // For this one run only.
                setConfirmed(false);
                void runs.start({ target, inputs, record, keep });
            }}
        >
            <div>
                <h1>{m.form.title(nameOf(target))}</h1>
                <p className="hint">
                    {step
                        ? `${m.step.on(step.message, step.table)}, ${m.step.when[step.stage]}, ${step.isAsync ? m.step.later : m.step.atOnce}`
                        : api
                          ? `${m.form.fromApi(api.name)}${api.fields.length ? "" : ` ${m.form.noInputs}`}`
                          : m.form.own}
                </p>
            </div>
            {isForEvery && <p className="notice">{m.step.everyTable}</p>}
            {step && !step.isActive && <p className="notice">{m.step.isOff}</p>}
            {isChangeStep(step) ? (
                <ChangeFields client={client} step={step} draft={draft} problems={problems} onDraft={onDraft} />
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
            ) : isForEvery ? null : (
                <OwnInputs client={client} inputs={inputs} add={m.form.addInput} problems={problems} onChange={change} />
            )}
            {isChangeStep(step) && columns.length > 0 && !listensTo(step, columns) && <p className="notice">{m.step.notCalled(step.filter.join(", "))}</p>}
            {!step && (
                <div className="stack tight" role="group" aria-label={m.form.data}>
                    <strong>{m.form.data}</strong>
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
                </div>
            )}
            <div className="foot">
                {runs.failure && <FailureNote of={runs.failure} title={m.form.failed} />}
                {runs.failure?.mayHaveWritten && <p className="problem">{m.form.mayHaveWritten}</p>}
                {isChecked && isWrong && <p className="problem">{m.form.checkInputs}</p>}
                <button type="submit" className="button primary large" disabled={isRunning || isForEvery || (keep && !isConfirmed)}>
                    <Icon name="play" />
                    {isRunning ? m.form.running : keep ? m.form.startKeep : m.form.startTrial}
                </button>
            </div>
        </form>
    );
}
