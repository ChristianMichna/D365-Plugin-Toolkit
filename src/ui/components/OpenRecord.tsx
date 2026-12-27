/** Shows a record in the app, in the browser of the user. */
import { useState } from "react";
import { failureOf, type Failure } from "../../app/loadable";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { FailureNote } from "./LoadState";

export type OpenRecordPage = (table: string, id: string) => Promise<void>;

export function OpenRecord({ table, id, onOpen }: { table: string; id: string; onOpen: OpenRecordPage }) {
    const m = useMessages();
    const [failure, setFailure] = useState<Failure | null>(null);
    const open = async () => {
        setFailure(null);
        await onOpen(table, id).catch((error: unknown) => setFailure(failureOf(error)));
    };
    return (
        <>
            <button type="button" className="button" onClick={() => void open()}>
                <Icon name="open" />
                {m.records.open}
            </button>
            {failure && <FailureNote of={failure} title={m.records.notOpened} />}
        </>
    );
}
