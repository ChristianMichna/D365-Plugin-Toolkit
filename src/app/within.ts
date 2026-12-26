import { ProblemError } from "../core/errors";

/** Nobody waits longer than this for a query. */
export const QUERY_LIMIT_MS = 30_000;
/** Dataverse ends a call after two minutes. */
export const RUN_LIMIT_MS = 150_000;

/** The host cannot cancel a request, so a late answer is ignored. */
export async function within<T>(limitMs: number, work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new ProblemError("timeLimit", `Dataverse did not answer within ${limitMs / 1000} seconds.`)), limitMs);
    });
    try {
        return await Promise.race([work, limit]);
    } finally {
        clearTimeout(timer);
    }
}
