/** What the window tells of a test case. */
import type { Failure } from "../app/loadable";
import { keyOf, type Attempt } from "../app/runStore";
import { orderOf, type CaseOrder, type TestCase } from "../core/cases";
import { differencesOf, inWords, otherLines, type Difference, type Outcome } from "../core/outcome";
import { idOf, type Target } from "../core/run";
import type { Messages } from "./i18n";

type Verdict =
    /** What it runs is not there any more, or takes other inputs now. */
    | { kind: "gone" | "unfit" }
    /** Not run with this build. */
    | { kind: "open" }
    | { kind: "failed"; failure: Failure }
    | { kind: "expected" }
    | { kind: "other"; differences: Difference[] };

export interface KnownCase {
    testCase: TestCase;
    /** Null when what it runs is gone. */
    order: CaseOrder | null;
    /** See `keyOf` of the runs. */
    key: string | null;
    state: Verdict;
    /** Files its run went through that were written after the build. */
    newer: string[];
}

/** Whether nothing has changed since: neither the build nor how the step is registered. Without a build to run, a try says something until there is one. */
export const isCurrent = ({ at, builtAt, step }: Attempt, target: Target, build: number): boolean =>
    (builtAt === null ? at >= build : builtAt === build) && JSON.stringify(step) === JSON.stringify(target.step);

function stateOf({ expected }: TestCase, order: CaseOrder, attempt: Attempt | undefined, builtAt: number): Verdict {
    if (!order.isFit) return { kind: "unfit" };
    if (!attempt || !isCurrent(attempt, order.target, builtAt)) return { kind: "open" };
    if (!attempt.outcome) return attempt.failure ? { kind: "failed", failure: attempt.failure } : { kind: "open" };
    const differences = differencesOf(expected, attempt.outcome);
    return differences.length ? { kind: "other", differences } : { kind: "expected" };
}

/** @param areAllKnown False when the environment has not said what calls the classes, so that nothing is known to be gone. */
export const knownCases = (cases: TestCase[], targets: Target[], areAllKnown: boolean, attempts: Record<string, Attempt>, builtAt: number): KnownCase[] =>
    cases.map((testCase) => {
        // Without its Custom API a class would take the inputs unchecked.
        const order = areAllKnown ? orderOf(testCase, targets) : null;
        if (!order) return { testCase, order, key: null, state: { kind: areAllKnown ? "gone" : "open" }, newer: [] };
        const key = keyOf({ target: order.target, inputs: order.typed, record: testCase.record });
        const state = stateOf(testCase, order, attempts[key], builtAt);
        return { testCase, order, key, state, newer: ["expected", "other"].includes(state.kind) ? (attempts[key]?.newer ?? []) : [] };
    });

/** The test case the form or the run in view belongs to: the one with its inputs, or the one the user has opened and changed since. */
export function caseInView(known: KnownCase[], opened: string | null, target: Target, key: string): KnownCase | null {
    const same = known.find((each) => each.key === key && each.order?.isFit);
    const chosen = known.find(({ testCase, order }) => testCase.id === opened && order?.target && idOf(order.target) === idOf(target));
    // Without what does not fit any more, its inputs can be those of another case.
    if (chosen && (chosen.key === key || !chosen.order?.isFit)) return chosen;
    return same ?? chosen ?? null;
}

const plain = (text: string | null, m: Messages): string => (text === null ? m.step.removed : inWords(text, m.cases.newRecord, m.cases.anyDate));

/** An outcome in one line. Null stands for every run without an error. */
export function tellOutcome(outcome: Outcome | null, m: Messages): string {
    if (outcome?.error != null) return m.cases.error(plain(outcome.error, m));
    const counts = new Map<string, number>();
    for (const { name } of outcome?.calls ?? []) counts.set(name, (counts.get(name) ?? 0) + 1);
    const values = outcome?.values.map(({ name, text }) => `${name} = ${plain(text, m)}`) ?? [];
    return [...values, ...[...counts].map(([call, count]) => `${count} × ${call}`)].join(", ") || m.cases.noError;
}

function tellDifference({ kind, expected, got }: Difference, m: Messages): string {
    const { cases } = m;
    if (kind === "error") return got ? cases.error(plain(got.text, m)) : cases.noError;
    const { name = "" } = expected ?? got ?? {};
    const tell = (text: string | null) => (kind === "value" ? `${name} = ${plain(text, m)}` : name);
    if (!got) return cases.missing(tell(expected?.text ?? null));
    if (!expected) return cases.additional(tell(got.text));
    if (kind === "value") {
        const typeOf = (type: string | null) => (expected.type === got.type ? "" : ` (${type})`);
        return cases.instead(`${tell(got.text)}${typeOf(got.type)}`, `${plain(expected.text, m)}${typeOf(expected.type)}`);
    }
    const [is, was] = otherLines(got.text ?? "", expected.text ?? "").map((lines) => plain(lines.join(", "), m));
    return `${name}: ${is || was ? cases.instead(is || cases.nothing, was || cases.nothing) : cases.otherOrder}`;
}

export const tellDifferences = (differences: Difference[], m: Messages): string => differences.map((each) => tellDifference(each, m)).join("; ");
