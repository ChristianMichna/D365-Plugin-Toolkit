/** What the window tells of a test case. */
import type { Failure } from "../app/loadable";
import { keyOf, type Attempt } from "../app/runStore";
import { ANY_DATE, differencesOf, orderOf, type CaseOrder, type Difference, type Outcome, type TestCase } from "../core/cases";
import { NEW_RECORD } from "../core/compare";
import type { Target } from "../core/run";
import type { Messages } from "./i18n";

type CaseState =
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
    state: CaseState;
    /** Files its run went through that were written after the build. */
    newer: string[];
}

function stateOf({ expected }: TestCase, order: CaseOrder, attempt: Attempt | undefined, builtAt: number): CaseState {
    if (!order.isFit) return { kind: "unfit" };
    // Without a build to run, the try says something until there is one.
    if (!attempt || (attempt.builtAt === null ? attempt.at < builtAt : attempt.builtAt !== builtAt)) return { kind: "open" };
    if (!attempt.outcome) return attempt.failure ? { kind: "failed", failure: attempt.failure } : { kind: "open" };
    const differences = differencesOf(expected, attempt.outcome);
    return differences.length ? { kind: "other", differences } : { kind: "expected" };
}

/** @param areAllKnown False when the environment has not said what calls the classes, so that nothing is known to be gone. */
export const knownCases = (cases: TestCase[], targets: Target[], areAllKnown: boolean, attempts: Record<string, Attempt>, builtAt: number): KnownCase[] =>
    cases.map((testCase) => {
        const order = orderOf(testCase, targets);
        if (!order) return { testCase, order, key: null, state: { kind: areAllKnown ? "gone" : "open" }, newer: [] };
        const key = keyOf({ target: order.target, inputs: order.typed, record: testCase.record });
        const state = stateOf(testCase, order, attempts[key], builtAt);
        return { testCase, order, key, state, newer: ["expected", "other"].includes(state.kind) ? (attempts[key]?.newer ?? []) : [] };
    });

const plain = (text: string | null, m: Messages): string =>
    text === null ? m.step.removed : text.replaceAll(NEW_RECORD, m.compare.newRecord(null, false)).replaceAll(ANY_DATE, m.cases.anyDate);

/** An outcome in one line. Null stands for every run without an error. */
export function tellOutcome(outcome: Outcome | null, m: Messages): string {
    if (outcome?.error != null) return m.cases.error(plain(outcome.error, m));
    const counts = new Map<string, number>();
    for (const { name } of outcome?.calls ?? []) counts.set(name, (counts.get(name) ?? 0) + 1);
    const values = outcome?.values.map(({ name, text }) => `${name} = ${plain(text, m)}`) ?? [];
    return [...values, ...[...counts].map(([call, count]) => `${count} × ${call}`)].join(", ") || m.cases.noError;
}

/** The lines of a text that the other one does not have. */
const ownLines = (text: string | null, other: string | null) => {
    const others = new Set(other?.split("\n"));
    return (text?.split("\n") ?? []).filter((line) => !others.has(line)).map((line) => line.trim());
};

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
    const [is, was] = [ownLines(got.text, expected.text), ownLines(expected.text, got.text)].map((lines) => plain(lines.join(", "), m) || cases.nothing);
    return `${name}: ${cases.instead(is ?? "", was ?? "")}`;
}

export const tellDifferences = (differences: Difference[], m: Messages): string => differences.map((each) => tellDifference(each, m)).join("; ");
