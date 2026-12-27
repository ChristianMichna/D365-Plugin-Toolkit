/** A question to the environment whose answer the window shows. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { loaded, type Loadable } from "./loadable";
import { QUERY_LIMIT_MS } from "./within";

export interface QueryState<Asked, Answer> {
    answer: Loadable<Answer>;
    /** Only the answer to the last one counts. Null for nothing to ask. */
    ask: (asked: Asked | null) => Promise<void>;
}

export function createQueryStore<Asked, Answer>(query: (asked: Asked) => Promise<Answer>): StoreApi<QueryState<Asked, Answer>> {
    /** What the answer in view, or the one on its way, is about. */
    let current = "null";
    let turns = 0;
    return createStore<QueryState<Asked, Answer>>((set, get) => ({
        answer: { status: "idle" },
        async ask(asked) {
            const turn = ++turns;
            const about = JSON.stringify(asked);
            // What is known stays in view until there is a better answer.
            const isKnown = about === current && get().answer.status === "ready";
            current = about;
            if (!isKnown) set({ answer: { status: asked === null ? "idle" : "loading" } });
            if (asked === null) return;
            const answer = await loaded(QUERY_LIMIT_MS, query(asked));
            if (turn === turns && (!isKnown || answer.status === "ready")) set({ answer });
        },
    }));
}
