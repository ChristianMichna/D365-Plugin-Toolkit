/** Picks a column of a table by its logical name or its label. */
import { useState } from "react";
import type { Field } from "../../core/customApis";
import { useMessages } from "../i18n";
import { Choice, Picker, SearchBox } from "./Picker";

interface Props {
    label: string;
    columns: Field[];
    /** Those the step listens to. They come first. */
    filter: string[];
    picked: string;
    describedBy: string;
    onPick: (column: Field) => void;
}

function Columns({ label, columns, filter, onPick, onClose }: Omit<Props, "picked" | "describedBy"> & { onClose: () => void }) {
    const m = useMessages();
    const [text, setText] = useState("");
    const wanted = text.trim().toLowerCase();
    const found = columns.filter(({ name, label: shown }) => name.includes(wanted) || shown.toLowerCase().includes(wanted));
    const listened = found.filter(({ name }) => filter.includes(name));
    const group = (title: string, of: Field[]) =>
        of.length > 0 && (
            <div role="group" aria-label={title}>
                <span className="label">{title}</span>
                {of.map((column) => (
                    <Choice
                        key={column.name}
                        name={column.name}
                        detail={column.label === column.name ? m.types[column.type] : column.label}
                        onPick={() => onPick(column)}
                    />
                ))}
            </div>
        );
    return (
        <SearchBox label={label} placeholder={m.step.searchColumn} text={text} onText={setText} onClose={onClose}>
            {!found.length && <p className="hint">{m.records.nothing}</p>}
            <div className="found">
                {group(m.step.listened, listened)}
                {group(
                    filter.length ? m.step.others : m.step.all,
                    found.filter((column) => !listened.includes(column)),
                )}
            </div>
        </SearchBox>
    );
}

export function ColumnField({ picked, describedBy, onPick, ...props }: Props) {
    const m = useMessages();
    return (
        <Picker label={props.label} picked={picked || null} invitation={m.step.pickColumn} describedBy={describedBy}>
            {(close) => (
                <Columns
                    {...props}
                    onClose={close}
                    onPick={(column) => {
                        onPick(column);
                        close();
                    }}
                />
            )}
        </Picker>
    );
}
