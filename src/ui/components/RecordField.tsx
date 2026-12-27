/** Picks a record by its name or its id. */
import { useEffect, useState } from "react";
import { useStore } from "zustand";
import { createRecordStore } from "../../app/recordStore";
import type { DataverseClient } from "../../core/ports";
import type { FoundRecord } from "../../core/records";
import { useMessages } from "../i18n";
import { LoadState } from "./LoadState";
import { Choice, Picker, SearchBox } from "./Picker";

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
        <SearchBox label={label} placeholder={m.records.search} text={text} onText={setText} onClose={onClose}>
            <LoadState of={found} onRetry={() => void find(table, text)} />
            {found.status === "ready" && !found.value.length && <p className="hint">{m.records.nothing}</p>}
            {found.status === "ready" && (
                <div className="found">
                    {found.value.map((record) => (
                        <Choice key={record.id} name={record.name} detail={record.id} onPick={() => onPick(record)} />
                    ))}
                </div>
            )}
        </SearchBox>
    );
}

export function RecordField({ client, label, table, picked, describedBy, onPick }: Props) {
    const m = useMessages();
    return (
        <Picker
            label={label}
            picked={picked?.name ?? null}
            invitation={m.records.choose}
            describedBy={describedBy}
            isDisabled={!table.trim()}
            onClear={() => onPick(null)}
        >
            {(close) => (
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
        </Picker>
    );
}
