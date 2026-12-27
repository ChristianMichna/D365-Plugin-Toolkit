/** What the window tells of two runs next to each other. */
import type { Run } from "../app/runStore";
import type { Comparison } from "../core/compare";
import { isSameText } from "../core/matching";
import type { Call, ChangedColumn } from "../core/recording";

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
    const isOther = ({ before: was, after: is }: CallChange) =>
        was && is && !(isSameText(was.request, is.request) && isSameText(was.answer, is.answer) && isSameText(was.error, is.error));
    return [...pairs.filter(isOther), ...pairs.filter((pair) => !pair.before || !pair.after)];
}

/** What the comparison comes to. */
export function verdictOf(before: Run, after: Run, { failure, plain }: Comparison, changed: CallChange[]) {
    const [was, is] = [before.recording.crash, after.recording.crash];
    if (was && !is) return "fixed";
    if (!was && is) return "broken";
    if (failure) return failure === "same" ? "sameFailure" : failure === "other" ? "otherFailure" : "someFailure";
    const isSame = (one: ChangedColumn[], other: ChangedColumn[]) =>
        one.length === other.length &&
        one.every(({ name, type, text }, index) => {
            const is = other[index];
            return name === is?.name && type === is.type && isSameText(text && plain.before(text), is.text && plain.after(is.text));
        });
    const [{ outputs, target }, fresh] = [before.recording, after.recording];
    return isSame(outputs, fresh.outputs) && isSame(target, fresh.target) && !changed.length ? "sameResult" : "otherResult";
}
