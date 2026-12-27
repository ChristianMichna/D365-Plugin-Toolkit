/** The left side: what the class gets when it runs, entered by the user or from a real click. */
import { useId, type ComponentProps, type ReactNode } from "react";
import { isChangeStep, isForEveryTable, listensTo, loadValues } from "../../core/change";
import { loadColumns } from "../../core/columns";
import type { Field } from "../../core/customApis";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import type { Target } from "../../core/run";
import { draftKey, type Draft } from "../../app/draft";
import { useMessages } from "../i18n";
import { useQuery } from "../query";
import { ChangeInputs } from "./ChangeInputs";
import { InputField, OwnInputs, ProblemNote } from "./InputFields";
import type { OpenRecordPage } from "./OpenRecord";
import { RealCalls } from "./RealCalls";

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

interface KeepProps {
    draft: Draft;
    environment: string;
    isConfirmed: boolean;
    onDraft: (draft: Draft) => void;
    onConfirm: (isConfirmed: boolean) => void;
}

/** Whether what the code writes stays. Only the user decides that, for each run anew. */
function Keep({ draft, environment, isConfirmed, onDraft, onConfirm }: KeepProps) {
    const m = useMessages().form;
    return (
        <section className="stack tight" role="group" aria-label={m.data}>
            <label className="line">
                <input type="checkbox" checked={draft.keep} onChange={({ target }) => onDraft({ ...draft, keep: target.checked })} />
                {m.keep}
            </label>
            {draft.keep && (
                <label className="confirm">
                    <input type="checkbox" checked={isConfirmed} onChange={({ target }) => onConfirm(target.checked)} />
                    {m.confirmKeep(environment)}
                </label>
            )}
        </section>
    );
}

interface Props extends KeepProps, Pick<ComponentProps<typeof RealCalls>, "capture" | "attemptOf" | "runs" | "call" | "onCall"> {
    /** Of the form, so that the button that starts it can stand elsewhere. */
    id: string;
    /** With what the user has described for it. */
    target: Target;
    client: DataverseClient;
    problems: Record<string, InputProblem>;
    onOpenRecord: OpenRecordPage;
    onStart: () => void;
    /** Below the inputs. */
    children: ReactNode;
}

export function InputPanel({ id, target, client, problems, onOpenRecord, onStart, children, ...of }: Props) {
    const m = useMessages();
    const { draft, onDraft, environment, isConfirmed, onConfirm, ...ofCalls } = of;
    const { api, step } = target;
    const { inputs, record, isReal } = draft;
    const isRegistered = step !== null && step.id !== null;
    const change = isChangeStep(step) && !isReal ? step : null;
    const isNew = change?.message === "Create";
    const values = useQuery(
        ({ table, id }: { table: string; id: string }) => loadValues(client, table, id),
        change && !isNew && record ? { table: change.table, id: record.id } : null,
        true,
    );
    const columns = useQuery(
        ({ table, isNew }: { table: string; isNew: boolean }) => loadColumns(client, table, isNew),
        change && change.message !== "Delete" ? { table: change.table, isNew } : null,
    );
    const named = inputs.flatMap(({ name }) => (name ? [name] : []));
    const setInputs = (changed: TypedInput[]) => onDraft({ ...draft, inputs: changed });
    const origin = (real: boolean) => (
        <button
            type="button"
            aria-pressed={isReal === real}
            onClick={() => {
                onDraft({ ...draft, isReal: real });
                if (!real || isReal || !step?.id) return;
                // Waiting changes settings of the environment, so it only begins with this click.
                void ofCalls.capture.open(step.id);
                if (step.isActive) void ofCalls.capture.wait();
            }}
        >
            {real ? m.inputs.real : m.inputs.own}
        </button>
    );
    const own = change ? (
        <>
            <ChangeInputs
                client={client}
                step={change}
                draft={draft}
                problems={problems}
                columns={columns}
                values={values}
                onDraft={onDraft}
                onOpenRecord={onOpenRecord}
            />
            {named.length > 0 && !listensTo(change, named) && <p className="notice">{m.step.notCalled(change.filter.join(", "))}</p>}
        </>
    ) : api ? (
        <>
            {!api.fields.length && <p className="hint">{m.form.noInputs}</p>}
            {inputs.map((input, index) => {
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
                            onChange={(changed) => setInputs(inputs.with(index, changed))}
                        />
                    )
                );
            })}
        </>
    ) : step && isForEveryTable(step) ? (
        <p className="notice">{isRegistered ? m.step.everyTable : m.trigger.first}</p>
    ) : (
        <>
            <h3>{m.form.inputs}</h3>
            {!step && <p className="hint">{m.form.own}</p>}
            <OwnInputs client={client} inputs={inputs} add={m.form.addInput} problems={problems} onChange={setInputs} />
        </>
    );
    return (
        <aside className="panel inputs" aria-label={m.inputs.title}>
            {!api && step && (
                <div className="segments" role="group" aria-label={m.inputs.origin}>
                    {origin(false)}
                    {origin(true)}
                </div>
            )}
            {step && !step.isActive && !isReal && <p className="notice">{m.step.isOff}</p>}
            <form
                key={draftKey(target)}
                id={id}
                onSubmit={(event) => {
                    event.preventDefault();
                    onStart();
                }}
            >
                {!isReal || !step ? (
                    own
                ) : isRegistered ? (
                    <RealCalls step={step} environment={environment} {...ofCalls} />
                ) : (
                    <p className="notice">{m.calls.noStep(environment)}</p>
                )}
                {!step && <Keep {...{ draft, environment, isConfirmed, onDraft, onConfirm }} />}
            </form>
            {!isReal && children}
        </aside>
    );
}
