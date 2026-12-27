/** Fields for the inputs of a plug-in, by their type. */
import { useId } from "react";
import { INPUT_TYPES, type InputType } from "../../core/helper";
import type { InputProblem, TypedInput } from "../../core/inputs";
import type { DataverseClient } from "../../core/ports";
import { newInput } from "../../app/draft";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { RecordField } from "./RecordField";

interface FieldProps {
    client: DataverseClient;
    input: TypedInput;
    label: string;
    /** Its place among the inputs, see `prepareInputs`. */
    place: string;
    problems: Record<string, InputProblem>;
    /** The definition of the Custom API names it. */
    isTableFixed?: boolean;
    tables?: string[];
    /** What an empty field stands for. */
    empty?: string;
    describedBy: string;
    onChange: (input: TypedInput) => void;
}

interface TableFieldProps {
    label: string;
    table: string | undefined;
    /** To choose from. Undefined where the user has to know it. */
    tables?: string[];
    onChange: (table: string) => void;
}

function TableField({ label, table = "", tables, onChange }: TableFieldProps) {
    const m = useMessages();
    if (tables)
        return (
            <select className="field" aria-label={`${label}: ${m.form.pickTable}`} value={table} onChange={({ target }) => onChange(target.value)}>
                <option value="">{m.form.pickTable}</option>
                {tables.map((name) => (
                    <option key={name}>{name}</option>
                ))}
            </select>
        );
    return (
        <input
            className="field"
            aria-label={`${label}: ${m.form.table}`}
            placeholder={m.form.table}
            value={table}
            onChange={({ target }) => onChange(target.value)}
        />
    );
}

function RecordInput({ client, input, label, isTableFixed, tables, describedBy, onChange }: FieldProps) {
    return (
        <div className="stack tight">
            {!isTableFixed && <TableField label={label} table={input.table} tables={tables} onChange={(table) => onChange({ ...input, table, value: null })} />}
            <RecordField
                client={client}
                label={label}
                table={input.table ?? ""}
                picked={input.value ? { id: input.value, name: input.recordName ?? input.value } : null}
                describedBy={describedBy}
                onPick={(record) => onChange({ ...input, value: record?.id ?? null, recordName: record?.name })}
            />
        </div>
    );
}

function EntityInput({ client, input, label, place, problems, isTableFixed, describedBy, onChange }: FieldProps) {
    const m = useMessages();
    return (
        <div className="stack nested">
            {!isTableFixed && <TableField label={label} table={input.table} onChange={(table) => onChange({ ...input, table })} />}
            <input
                className="field"
                aria-label={`${label}: ${m.form.id}`}
                aria-describedby={describedBy}
                placeholder={m.form.id}
                value={input.value ?? ""}
                onChange={({ target }) => onChange({ ...input, value: target.value })}
            />
            <OwnInputs
                client={client}
                inputs={input.items ?? []}
                add={m.form.addColumn}
                place={`${place}.`}
                problems={problems}
                onChange={(items) => onChange({ ...input, items })}
            />
        </div>
    );
}

export function InputField(props: FieldProps) {
    const m = useMessages();
    const { input, label, describedBy, onChange } = props;
    const empty = props.empty ?? m.form.empty;
    const shared = { className: "field", "aria-label": label, "aria-describedby": describedBy };
    const set = (value: string) => onChange({ ...input, value });
    const value = input.value ?? "";
    switch (input.type) {
        case "EntityReference":
            return <RecordInput {...props} />;
        case "Entity":
            return <EntityInput {...props} />;
        case "EntityCollection":
            return <p className="notice">{m.form.collection}</p>;
        case "Boolean":
            return (
                <select {...shared} value={value} onChange={({ target }) => set(target.value)}>
                    <option value="">{empty}</option>
                    <option value="true">{m.form.yes}</option>
                    <option value="false">{m.form.no}</option>
                </select>
            );
        case "DateTime":
            return (
                <input
                    {...shared}
                    type={input.column?.behavior === "DateOnly" ? "date" : "datetime-local"}
                    step={1}
                    value={value}
                    onChange={({ target }) => set(target.value)}
                />
            );
        case "StringArray":
            return (
                <textarea
                    {...shared}
                    rows={3}
                    placeholder={m.form.list}
                    value={(input.items ?? []).map((item) => item.value ?? "").join("\n")}
                    onChange={({ target }) =>
                        onChange({ ...input, items: target.value ? target.value.split("\n").map((text) => ({ ...newInput(), value: text })) : [] })
                    }
                />
            );
        case "String":
            return (
                <textarea
                    {...shared}
                    rows={1}
                    placeholder={empty}
                    value={value}
                    onChange={({ target }) => set(target.value)}
                    // As in every other field. With Shift it makes a new line.
                    onKeyDown={(event) => {
                        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                        event.preventDefault();
                        event.currentTarget.form?.requestSubmit();
                    }}
                />
            );
        default:
            return <input {...shared} placeholder={empty} value={value} onChange={({ target }) => set(target.value)} />;
    }
}

export const ProblemNote = ({ id, of }: { id: string; of: InputProblem | undefined }) => {
    const { inputProblems } = useMessages();
    return (
        <span id={id} role="alert" className={of && "problem"}>
            {of && inputProblems[of]}
        </span>
    );
};

function OwnInput({ index, onRemove, ...props }: Omit<FieldProps, "label" | "describedBy"> & { index: number; onRemove: () => void }) {
    const m = useMessages();
    const id = useId();
    const { input, place, problems, onChange } = props;
    const label = input.name || `${m.form.value} ${index + 1}`;
    return (
        <li>
            <div className="own-input">
                <input
                    className="field"
                    aria-label={`${m.form.name} ${index + 1}`}
                    placeholder={m.form.name}
                    value={input.name}
                    onChange={({ target }) => onChange({ ...input, name: target.value })}
                />
                <select
                    className="field"
                    aria-label={`${m.form.type} ${index + 1}`}
                    value={input.type}
                    // A value of one type is none of another.
                    onChange={({ target }) => onChange({ name: input.name, type: target.value as InputType, value: null })}
                >
                    {INPUT_TYPES.map((type) => (
                        <option key={type} value={type}>
                            {m.types[type]}
                        </option>
                    ))}
                </select>
                <InputField {...props} label={label} describedBy={id} />
                <button type="button" className="button square" aria-label={m.form.removeRow(input.name)} onClick={onRemove}>
                    <Icon name="trash" />
                </button>
            </div>
            <ProblemNote id={id} of={problems[place]} />
        </li>
    );
}

interface OwnInputsProps extends Pick<FieldProps, "client" | "problems"> {
    inputs: TypedInput[];
    /** What the button for one more says. */
    add: string;
    /** What comes before the number of an input. */
    place?: string;
    onChange: (inputs: TypedInput[]) => void;
}

/** Inputs, or columns of a record, that the user names. */
export function OwnInputs({ client, inputs, add, place = "", problems, onChange }: OwnInputsProps) {
    return (
        <div className="stack">
            {inputs.length > 0 && (
                <ul className="plain">
                    {inputs.map((input, index) => (
                        <OwnInput
                            // They have no names of their own yet, and only the user changes their order by removing one.
                            key={index}
                            index={index}
                            client={client}
                            input={input}
                            place={`${place}${index}`}
                            problems={problems}
                            onChange={(changed) => onChange(inputs.with(index, changed))}
                            onRemove={() => onChange(inputs.toSpliced(index, 1))}
                        />
                    ))}
                </ul>
            )}
            <button type="button" className="button" onClick={() => onChange([...inputs, newInput()])}>
                <Icon name="plus" />
                {add}
            </button>
        </div>
    );
}
