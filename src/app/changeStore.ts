/** What the environment knows about the record a step is tried with. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { loadValues, type ChangeStep, type RecordValues } from "../core/change";
import { loadColumns } from "../core/columns";
import type { Field } from "../core/customApis";
import type { DataverseClient } from "../core/ports";
import { loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS } from "./within";

export interface ChangeState {
    /** Those the change can set. */
    columns: Loadable<Field[]>;
    values: Loadable<RecordValues>;
    findColumns: () => Promise<void>;
    readRecord: (id: string | null) => Promise<void>;
}

export function createChangeStore(client: DataverseClient, { message, table }: ChangeStep): StoreApi<ChangeState> {
    /** The one whose values are known or on their way. */
    let current: string | null = null;
    let asked = 0;
    return createStore<ChangeState>((set, get) => ({
        columns: { status: "idle" },
        values: { status: "idle" },
        async findColumns() {
            set({ columns: { status: "loading" } });
            set({ columns: await loaded(QUERY_LIMIT_MS, loadColumns(client, table, message === "Create")) });
        },
        async readRecord(id) {
            const turn = ++asked;
            // What is known stays in view until there is a better answer.
            const isKnown = id !== null && id === current && get().values.status === "ready";
            current = id;
            if (!isKnown) set({ values: { status: id ? "loading" : "idle" } });
            if (!id) return;
            const values = await loaded(QUERY_LIMIT_MS, loadValues(client, table, id));
            if (turn === asked && (!isKnown || values.status === "ready")) set({ values });
        },
    }));
}
