/** Asks for the change that sets a step off: the record, and which of its values change to what. */
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeStep, RecordValues } from "../../core/change";
import type { Field } from "../../core/customApis";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import { asInput, type Draft } from "../../app/draft";
import { useMessages } from "../i18n";
import type { Query } from "../query";
import { Icon } from "./Icon";
import { InputField, ProblemNote } from "./InputFields";
import { LoadState } from "./LoadState";
import { OpenRecord, type OpenRecordPage } from "./OpenRecord";
import { RecordField } from "./RecordField";

interface Props {
    client: DataverseClient;
    step: ChangeStep;
    draft: Draft;
    problems: Record<string, InputProblem>;
    /** Those the change can set. */
    columns: Query<Field[]>;
    /** Of the record. */
    values: Query<RecordValues>;
    onDraft: (draft: Draft) => void;
    onOpenRecord: OpenRecordPage;
}

interface RowProps extends Pick<Props, "client" | "problems"> {
    index: number;
    input: TypedInput;
    /** Null where there is no record to compare with. */
    now: string | null;
    onChange: (input: TypedInput) => void;
    onRemove: () => void;
}

function ChangedValue({ client, index, input, now, problems, onChange, onRemove }: RowProps) {
    const m = useMessages();
    const id = useId();
    const { column: field, name } = input;
    return (
        <li className="changed">
            <div className="line spread">
                <strong className="name">{name}</strong>
                <button type="button" className="button bare" aria-label={m.inputs.keepValue(name)} title={m.inputs.keepValue(name)} onClick={onRemove}>
                    <Icon name="close" />
                </button>
            </div>
            <div className={now === null ? "pair new" : "pair"}>
                {now !== null && (
                    <span className="before">
                        <span className="unseen">{m.inputs.now} </span>
                        {now}
                    </span>
                )}
                <InputField
                    client={client}
                    input={input}
                    label={name}
                    place={String(index)}
                    problems={problems}
                    isTableFixed={field?.table != null}
                    tables={field?.tables}
                    empty={m.step.emptied}
                    describedBy={id}
                    onChange={onChange}
                />
            </div>
            <ProblemNote id={id} of={problems[index]} />
        </li>
    );
}

interface Value {
    name: string;
    label: string;
    /** Null for an empty one. */
    text: string | null;
    /** Undefined where the change cannot set it. */
    column: Field | undefined;
    isListened: boolean;
}

const rankOf = ({ column, text, isListened }: Value) => (isListened ? 0 : !column ? 3 : text === null ? 2 : 1);

interface AllValuesProps {
    values: Value[];
    isNew: boolean;
    /** Whether the record has told what it holds. */
    isKnown: boolean;
    onPick: (column: Field) => void;
}

function AllValues({ values, isNew, isKnown, onPick }: AllValuesProps) {
    const m = useMessages();
    const [text, setText] = useState("");
    const wanted = text.trim().toLowerCase();
    const found = values.filter((each) => [each.name, each.label, each.text ?? ""].some((of) => of.toLowerCase().includes(wanted)));
    const title = isNew ? m.inputs.columns : m.inputs.all;
    return (
        <section className="all-values" aria-label={title}>
            <div className="line spread">
                <h3>{title}</h3>
                <input
                    type="search"
                    className="field"
                    aria-label={m.records.searchValue}
                    placeholder={m.inputs.search}
                    value={text}
                    onChange={({ target }) => setText(target.value)}
                    // It would start the run.
                    onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
                />
            </div>
            <p className="hint">{isNew ? m.inputs.pickNew : m.inputs.pick}</p>
            <ul className="plain columns">
                {found.map(({ name, label, text, column, isListened }) => {
                    const cells = (
                        <>
                            <span className="hint">
                                {name}
                                {isListened && (
                                    <span className="listened" title={m.inputs.isListened}>
                                        <span className="unseen">{m.inputs.isListened}</span>
                                    </span>
                                )}
                            </span>
                            <span className={text === null ? "hint shown" : "shown"}>{text ?? (isKnown ? m.step.emptied : label)}</span>
                        </>
                    );
                    return (
                        <li key={name}>
                            {column ? (
                                <button type="button" className="row" onClick={() => onPick(column)}>
                                    {cells}
                                </button>
                            ) : (
                                <div className="row">{cells}</div>
                            )}
                        </li>
                    );
                })}
            </ul>
            {!found.length && <p className="hint">{m.records.nothing}</p>}
        </section>
    );
}

export function ChangeInputs({ client, step, draft, problems, columns, values, onDraft, onOpenRecord }: Props) {
    const m = useMessages();
    const ids = { record: useId(), columns: useId() };
    const changed = useRef<HTMLUListElement>(null);
    /** The user has just picked a value, and wants to change it. */
    const isPicked = useRef(false);
    useEffect(() => {
        if (!isPicked.current) return;
        isPicked.current = false;
        const field = changed.current?.querySelector<HTMLElement>("li:last-child .field");
        field?.focus();
        if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.select();
    });
    const { inputs, record } = draft;
    const isNew = step.message === "Create";
    const hasColumns = step.message !== "Delete";
    const known = columns.answer.status === "ready" ? columns.answer.value : [];
    const held = values.answer.status === "ready" ? values.answer.value : null;
    const listened = step.message === "Update" ? step.filter : [];
    const filled = held?.filled ?? [];
    const all: Value[] = [
        ...filled.map(({ name, text }) => ({ name, text, column: known.find((column) => column.name === name) })),
        ...known.filter(({ name }) => !filled.some((each) => each.name === name)).map((column) => ({ name: column.name, text: null, column })),
    ]
        .filter(({ name }) => !inputs.some((input) => input.name === name))
        .map((each) => ({ ...each, label: each.column?.label ?? "", isListened: listened.includes(each.name) }))
        // What the step listens to is what most people want to change. What nobody can change comes last.
        .sort((a, b) => rankOf(a) - rankOf(b));
    const shown = ({ name, column }: TypedInput) => {
        const value = column && held?.of(column);
        if (value == null) return held ? m.form.empty : "";
        if (column?.type === "DateTime") return m.moment(value, column.behavior);
        return column?.type === "Boolean" ? (value === "true" ? m.form.yes : m.form.no) : (filled.find((each) => each.name === name)?.text ?? value);
    };
    const pick = (column: Field) => {
        // With the value of today, because an empty one would empty the column.
        onDraft({ ...draft, inputs: [...inputs, held?.input(column) ?? asInput(column)] });
        isPicked.current = true;
    };
    return (
        <>
            {!isNew && (
                <div className="stack tight">
                    <div className="picked">
                        <RecordField
                            client={client}
                            label={m.step.record}
                            table={step.table}
                            picked={record}
                            describedBy={ids.record}
                            onPick={(picked) => onDraft({ ...draft, record: picked })}
                        />
                        {record && <OpenRecord key={record.id} table={step.table} id={record.id} onOpen={onOpenRecord} />}
                    </div>
                    <ProblemNote id={ids.record} of={problems.record} />
                    <LoadState of={values.answer} onRetry={values.askAgain} />
                </div>
            )}
            {hasColumns && (
                <>
                    {(inputs.length > 0 || problems.columns) && (
                        <section className="card" aria-label={isNew ? m.inputs.newValues : m.inputs.changes}>
                            {!isNew && inputs.length > 0 && (
                                <div className="pair label" aria-hidden="true">
                                    <span>{m.inputs.now}</span>
                                    <span>{m.inputs.next}</span>
                                </div>
                            )}
                            <ul ref={changed} className="plain">
                                {inputs.map((input, index) => (
                                    <ChangedValue
                                        key={input.name}
                                        index={index}
                                        client={client}
                                        input={input}
                                        now={isNew ? null : shown(input)}
                                        problems={problems}
                                        onChange={(next) => onDraft({ ...draft, inputs: inputs.with(index, next) })}
                                        onRemove={() => onDraft({ ...draft, inputs: inputs.toSpliced(index, 1) })}
                                    />
                                ))}
                            </ul>
                            <ProblemNote id={ids.columns} of={problems.columns} />
                        </section>
                    )}
                    <LoadState of={columns.answer} onRetry={columns.askAgain} />
                    {(isNew || values.answer.status === "ready" || values.answer.status === "failed") && columns.answer.status === "ready" && (
                        <AllValues key={record?.id} values={all} isNew={isNew} isKnown={held !== null} onPick={pick} />
                    )}
                </>
            )}
        </>
    );
}
