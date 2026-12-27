/** What the window tells of two runs next to each other. */
import type { Run } from "../app/runStore";
import type { Comparison } from "../core/compare";
import type { Call } from "../core/recording";

/** A call of each run that belong together. Null where the other run has made none. */
export interface CallChange {
    before: Call | null;
    after: Call | null;
}

/** The calls of both that asked or got something else, with the ids of new records made the same, and then those of only one run. */
export function changedCalls({ calls, plain }: Comparison, before: Run, after: Run): CallChange[] {
    const tell = (call: Call | undefined, of: (text: string) => string): Call | null =>
        call ? { ...call, request: of(call.request), answer: call.answer && of(call.answer), error: call.error && of(call.error) } : null;
    const pairs = calls.map((pair) => ({
        before: tell(before.recording.calls[pair.before ?? -1], plain.before),
        after: tell(after.recording.calls[pair.after ?? -1], plain.after),
    }));
    const isOther = ({ before: was, after: is }: CallChange) => was && is && (was.request !== is.request || was.answer !== is.answer || was.error !== is.error);
    return [...pairs.filter(isOther), ...pairs.filter((pair) => !pair.before || !pair.after)];
}

/** What the comparison comes to. */
export function verdictOf(before: Run, after: Run, { isSameFailure, plain }: Comparison, changed: CallChange[]) {
    const [was, is] = [before.recording.crash, after.recording.crash];
    if (was && !is) return "fixed";
    if (!was && is) return "broken";
    if (was && is) return isSameFailure ? "sameFailure" : "otherFailure";
    const made = ({ recording: { outputs, target } }: Run, of: (text: string) => string) =>
        JSON.stringify([...outputs, ...target].map(({ name, type, text }) => [name, type, text && of(text)]));
    return made(before, plain.before) === made(after, plain.after) && !changed.length ? "sameResult" : "otherResult";
}
