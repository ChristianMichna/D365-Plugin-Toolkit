/** Picks a record by its name or its id. */
import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { createRecordStore } from "../../app/recordStore";
import type { DataverseClient } from "../../core/ports";
import type { FoundRecord } from "../../core/records";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

/** So that not every letter is a search of its own. */
const PAUSE_MS = 250;

interface Props {
    client: DataverseClient;
    label: string;
    table: string;
    /** What the user has picked, with the name to show. */
    picked: FoundRecord | null;
    describedBy: string;
    onPick: (record: FoundRecord | null) => void;
}

function Search({
    client,
    table,
    label,
    onPick,
    onClose,
}: Pick<Props, "client" | "table" | "label"> & { onPick: (record: FoundRecord) => void; onClose: () => void }) {
    const m = useMessages();
    const [text, setText] = useState("");
    // Of its own, because several can be open.
    const [store] = useState(() => createRecordStore(client));
    const { find, found } = useStore(store);
    useEffect(() => {
        const timer = setTimeout(() => void find(table, text), text ? PAUSE_MS : 0);
        return () => clearTimeout(timer);
    }, [find, table, text]);
    return (
        <div
            className="search"
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                onClose();
            }}
        >
            <input
                type="search"
                className="field"
                aria-label={`${label}: ${m.records.search}`}
                placeholder={m.records.search}
                autoFocus
                value={text}
                onChange={(event) => setText(event.target.value)}
                // It would start the run, with the record from before.
                onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            />
            <LoadState of={found} onRetry={() => void find(table, text)} />
            {found.status === "ready" && !found.value.length && <p className="hint">{m.records.nothing}</p>}
            {found.status === "ready" && (
                <div className="found">
                    {found.value.map((record) => (
                        <button key={record.id} type="button" className="row" onClick={() => onPick(record)}>
                            <span className="row-text">
                                <span>{record.name}</span>
                                <span className="technical">{record.id}</span>
                            </span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export function RecordField({ client, label, table, picked, describedBy, onPick }: Props) {
    const m = useMessages();
    const [isOpen, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    const close = () => {
        setOpen(false);
        opener.current?.focus();
    };
    return (
        <div className="stack tight">
            <div className="line">
                <button
                    ref={opener}
                    type="button"
                    className="field record"
                    aria-label={`${label}: ${picked?.name ?? m.records.choose}`}
                    aria-describedby={describedBy}
                    aria-expanded={isOpen}
                    disabled={!table.trim()}
                    onClick={() => setOpen(!isOpen)}
                >
                    <span className={picked ? "row-text" : "row-text hint"}>{picked?.name ?? m.records.choose}</span>
                    <Icon name="search" />
                </button>
                {picked && (
                    <button type="button" className="button square" aria-label={`${label}: ${m.records.clear}`} onClick={() => onPick(null)}>
                        <Icon name="close" />
                    </button>
                )}
            </div>
            {isOpen && (
                <Search
                    client={client}
                    table={table.trim()}
                    label={label}
                    onClose={close}
                    onPick={(record) => {
                        onPick(record);
                        close();
                    }}
                />
            )}
        </div>
    );
}
