/** Asks for the change that sets a step off: the record and its new values. */
import { useEffect, useId, useState } from "react";
import { useStore } from "zustand";
import { createChangeStore } from "../../app/changeStore";
import type { ChangeStep } from "../../core/change";
import type { Field } from "../../core/customApis";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import { newInput, type Draft } from "../draft";
import { useMessages } from "../i18n";
import { ColumnField } from "./ColumnField";
import { Icon } from "./Icon";
import { InputField, ProblemNote } from "./InputFields";
import { LoadState } from "./LoadState";
import { RecordField } from "./RecordField";

interface Props {
    client: DataverseClient;
    step: ChangeStep;
    draft: Draft;
    problems: Record<string, InputProblem>;
    onDraft: (draft: Draft) => void;
}

interface RowProps extends Pick<Props, "client" | "problems"> {
    index: number;
    input: TypedInput;
    /** Those that no other row has. */
    columns: Field[];
    /** The ones the step listens to. */
    filter: string[];
    /** Null where there is no record yet, or none to compare with. */
    before: string | null;
    onChange: (input: TypedInput) => void;
    onRemove: () => void;
}

function ChangeRow({ client, index, input, columns, filter, before, problems, onChange, onRemove }: RowProps) {
    const m = useMessages();
    const id = useId();
    const { column: field } = input;
    return (
        <tr>
            <td>
                <ColumnField
                    label={`${m.step.column} ${index + 1}`}
                    columns={columns}
                    filter={filter}
                    picked={input.name}
                    describedBy={id}
                    onPick={(column) => onChange({ name: column.name, type: column.type, value: null, column, ...(column.table && { table: column.table }) })}
                />
            </td>
            {before !== null && (
                <td className="before">
                    <div>{before}</div>
                </td>
            )}
            <td>
                {field && (
                    <InputField
                        client={client}
                        input={input}
                        label={input.name}
                        place={String(index)}
                        problems={problems}
                        isTableFixed={field.table !== null}
                        tables={field.tables}
                        empty={m.step.emptied}
                        describedBy={id}
                        onChange={onChange}
                    />
                )}
                <ProblemNote id={id} of={problems[index]} />
            </td>
            <td>
                <button type="button" className="button square" aria-label={m.form.removeRow(input.name)} onClick={onRemove}>
                    <Icon name="trash" />
                </button>
            </td>
        </tr>
    );
}

export function ChangeFields({ client, step, draft, problems, onDraft }: Props) {
    const m = useMessages();
    const ids = { record: useId(), columns: useId() };
    const [store] = useState(() => createChangeStore(client, step));
    const { columns, values, findColumns, readRecord } = useStore(store);
    const { inputs, record } = draft;
    const hasRecord = step.message !== "Create";
    const hasColumns = step.message !== "Delete";
    useEffect(() => {
        if (hasColumns) void findColumns();
    }, [hasColumns, findColumns]);
    useEffect(() => {
        if (!hasRecord || !hasColumns) return;
        const read = () => void readRecord(record?.id ?? null);
        read();
        // Somebody may have changed it in another window.
        window.addEventListener("focus", read);
        return () => window.removeEventListener("focus", read);
    }, [hasRecord, hasColumns, readRecord, record?.id]);

    const change = (changed: TypedInput[]) => onDraft({ ...draft, inputs: changed });
    const rows = inputs.length ? inputs : [newInput()];
    const known = columns.status === "ready" ? columns.value : [];
    const before = ({ column: field }: TypedInput) => {
        if (values.status !== "ready" || !field) return "";
        const value = values.value(field);
        if (value === null) return m.form.empty;
        if (field.type === "DateTime") return m.moment(value, field.behavior);
        return field.type === "Boolean" ? (value === "true" ? m.form.yes : m.form.no) : value;
    };
    return (
        <>
            {hasRecord && (
                <div className="stack tight">
                    <span>
                        <strong>{m.step.record}</strong> <span className="hint">{step.table}</span>
                    </span>
                    <RecordField
                        client={client}
                        label={m.step.record}
                        table={step.table}
                        picked={record}
                        describedBy={ids.record}
                        onPick={(picked) => onDraft({ ...draft, record: picked })}
                    />
                    <ProblemNote id={ids.record} of={problems.record} />
                </div>
            )}
            {hasColumns && (
                <div className="stack tight">
                    <span>
                        <strong>{hasRecord ? m.step.changes : m.step.columns}</strong>{" "}
                        <span className="hint">
                            {m.step.isTarget} {hasRecord && m.step.emptiesHint}
                        </span>
                    </span>
                    <LoadState of={columns} onRetry={() => void findColumns()} />
                    <LoadState of={values} onRetry={() => void readRecord(record?.id ?? null)} />
                    {columns.status === "ready" && (
                        <>
                            <table className="changes" aria-describedby={ids.columns}>
                                <thead>
                                    <tr>
                                        <th scope="col">{m.step.column}</th>
                                        {hasRecord && <th scope="col">{m.step.now}</th>}
                                        <th scope="col">{hasRecord ? m.step.next : m.form.value}</th>
                                        <th />
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((input, index) => (
                                        <ChangeRow
                                            // Only the user changes their order, by removing one.
                                            key={index}
                                            index={index}
                                            client={client}
                                            input={input}
                                            columns={known.filter(({ name }) => name === input.name || !rows.some((row) => row.name === name))}
                                            filter={step.message === "Update" ? step.filter : []}
                                            before={hasRecord ? before(input) : null}
                                            problems={problems}
                                            onChange={(changed) => change(rows.with(index, changed))}
                                            onRemove={() => change(rows.toSpliced(index, 1))}
                                        />
                                    ))}
                                </tbody>
                            </table>
                            <ProblemNote id={ids.columns} of={problems.columns} />
                            <button type="button" className="button" onClick={() => change([...rows, newInput()])}>
                                <Icon name="plus" />
                                {m.form.addColumn}
                            </button>
                        </>
                    )}
                </div>
            )}
        </>
    );
}
