/** What the window tells of a test case. */
import type { Failure } from "../app/loadable";
import { keyOf, type Attempt } from "../app/runStore";
import { isExpected, orderOf, type Outcome, type TestCase } from "../core/cases";
import { NEW_RECORD } from "../core/compare";
import type { Target } from "../core/run";
import type { Messages } from "./i18n";

type CaseState =
    /** What it runs is not there any more, or takes other inputs now. */
    | { kind: "gone" | "unfit" }
    /** Not run with this build. */
    | { kind: "open" }
    | { kind: "failed"; failure: Failure }
    | { kind: "expected" | "other"; outcome: Outcome; run: number | null };

export interface KnownCase {
    testCase: TestCase;
    /** What it runs now. Null when that is gone. */
    order: ReturnType<typeof orderOf>;
    /** See `keyOf` of the runs. */
    key: string | null;
    state: CaseState;
}

function stateOf({ expected }: TestCase, order: KnownCase["order"], attempt: Attempt | undefined, builtAt: number): CaseState {
    if (!order) return { kind: "gone" };
    if (Object.keys(order.problems).length) return { kind: "unfit" };
    if (attempt?.failure) return { kind: "failed", failure: attempt.failure };
    if (!attempt?.outcome || attempt.builtAt !== builtAt) return { kind: "open" };
    return { kind: isExpected(expected, attempt.outcome) ? "expected" : "other", outcome: attempt.outcome, run: attempt.run };
}

export const knownCases = (cases: TestCase[], targets: Target[], attempts: Record<string, Attempt>, builtAt: number): KnownCase[] =>
    cases.map((testCase) => {
        const order = orderOf(testCase, targets);
        const key = order && keyOf({ target: order.target, inputs: order.typed, record: testCase.record });
        return { testCase, order, key, state: stateOf(testCase, order, attempts[key ?? ""], builtAt) };
    });

/** An outcome in one line. Null stands for every run without an error. */
export function tellOutcome(outcome: Outcome | null, m: Messages): string {
    if (!outcome) return m.cases.noError;
    const plain = (text: string) => text.replaceAll(NEW_RECORD, m.compare.newRecord(null, false));
    if (outcome.error !== null) return m.cases.error(plain(outcome.error));
    const counts = new Map<string, number>();
    for (const call of outcome.calls) counts.set(call, (counts.get(call) ?? 0) + 1);
    const parts = [
        ...outcome.values.map(({ name, text }) => (text === null ? `${name} ${m.step.removed}` : `${name} = ${plain(text)}`)),
        ...[...counts].map(([call, count]) => `${count} × ${call}`),
    ];
    return parts.join(", ") || m.cases.noError;
}
