/** What the search for a record has found. */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { DataverseClient } from "../core/ports";
import { findRecords, type FoundRecord } from "../core/records";
import { loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS } from "./within";

export interface RecordState {
    found: Loadable<FoundRecord[]>;
    find: (table: string, text: string) => Promise<void>;
}

export const createRecordStore = (client: DataverseClient): StoreApi<RecordState> =>
    createStore<RecordState>((set, get) => ({
        found: { status: "idle" },
        async find(table, text) {
            const request: RecordState["found"] = { status: "loading" };
            set({ found: request });
            const found = await loaded(QUERY_LIMIT_MS, findRecords(client, table, text));
            if (get().found === request) set({ found });
        },
    }));
