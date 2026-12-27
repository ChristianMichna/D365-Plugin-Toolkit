import { useEffect, useState } from "react";
import { useStore } from "zustand";
import type { Loadable } from "../app/loadable";
import { createQueryStore } from "../app/queryStore";

export interface Query<Answer> {
    answer: Loadable<Answer>;
    askAgain: () => void;
}

/**
 * The answer to what is asked at the moment, null for nothing.
 * @param query The one of the first call is used.
 * @param isLive Asks again when the user comes back from another window, where it may have changed.
 */
export function useQuery<Asked, Answer>(query: (asked: Asked) => Promise<Answer>, asked: Asked | null, isLive = false): Query<Answer> {
    const [store] = useState(() => createQueryStore(query));
    const { answer, ask } = useStore(store);
    const about = JSON.stringify(asked);
    useEffect(() => {
        const askNow = () => void ask(JSON.parse(about) as Asked | null);
        askNow();
        if (!isLive) return;
        window.addEventListener("focus", askNow);
        return () => window.removeEventListener("focus", askNow);
    }, [ask, about, isLive]);
    return { answer, askAgain: () => void ask(asked) };
}
