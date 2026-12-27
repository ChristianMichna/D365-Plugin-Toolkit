/** What the window tells of a test case. */
import type { Failure } from "../app/loadable";
import { orderKey, type Attempt } from "../app/runStore";
import { orderOf, type CaseOrder, type TestCase } from "../core/cases";
import { differencesOf, inWords, otherLines, type Difference, type Outcome } from "../core/outcome";
import { startOfDifference } from "../core/matching";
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
    /** See `orderKey` of the runs. */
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
        const key = orderKey({ target: order.target, inputs: order.typed, record: testCase.record });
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

/** In the narrow list. */
const [MOST_CHARACTERS, MOST_DIFFERENCES] = [120, 3];

/** What is different in two texts, without what long ones have in common before. */
function shorten(got: string, expected: string): [got: string, expected: string] {
    const start = startOfDifference(got, expected, MOST_CHARACTERS);
    const cut = (text: string) => `${start ? "…" : ""}${text.slice(start, start + MOST_CHARACTERS)}${text.length > start + MOST_CHARACTERS ? "…" : ""}`;
    return [cut(got), cut(expected)];
}

function tellDifference({ kind, expected, got }: Difference, m: Messages): string {
    const { cases } = m;
    const [is, was] = shorten(plain(got?.text ?? null, m), plain(expected?.text ?? null, m));
    if (kind === "error") return got ? cases.error(is) : cases.noError;
    const { name = "" } = expected ?? got ?? {};
    const tell = (text: string) => (kind === "value" ? `${name} = ${text}` : name);
    if (!got) return cases.missing(tell(was));
    if (!expected) return cases.additional(tell(is));
    if (kind === "value") {
        const areOther = expected.type && got.type && expected.type !== got.type;
        const typeOf = (type: string | null) => (areOther ? ` (${type})` : "");
        return cases.instead(`${tell(is)}${typeOf(got.type)}`, `${was}${typeOf(expected.type)}`);
    }
    const [own, other] = otherLines(got.text ?? "", expected.text ?? "").map((lines) => plain(lines.join(", "), m));
    if (!own && !other) return `${name}: ${cases.otherOrder}`;
    return `${name}: ${cases.instead(...shorten(own || cases.nothing, other || cases.nothing))}`;
}

export const tellDifferences = (differences: Difference[], m: Messages): string =>
    [
        ...differences.slice(0, MOST_DIFFERENCES).map((each) => tellDifference(each, m)),
        ...(differences.length > MOST_DIFFERENCES ? [m.cases.more(differences.length - MOST_DIFFERENCES)] : []),
    ].join("; ");
