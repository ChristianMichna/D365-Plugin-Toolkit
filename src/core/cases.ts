/** Test cases: inputs the user has saved, to run them again with every new build and to see whether the same comes of them. */
import { plainOf } from "./compare";
import { fitInputs, type Prepared, type TypedInput } from "./inputs";
import { isSameText } from "./matching";
import type { Environment, LocalStore } from "./ports";
import type { Recording } from "./recording";
import type { FoundRecord } from "./records";
import { idOf, prepare, type Target } from "./run";

/** What a run comes to for its caller. */
export interface Outcome {
    /** What Dataverse would show, or null without an error. */
    error: string | null;
    /** The outputs, and the columns of the Target a step has changed. Without a text it has removed the column. */
    values: Array<{ name: string; text: string | null }>;
    /** Calls that do more than read, such as "Create task", in the order of their names. */
    calls: string[];
}

export interface TestCase {
    id: string;
    name: string;
    /** See `idOf`. */
    target: string;
    className: string;
    /** As the user has entered them. */
    inputs: TypedInput[];
    /** The one whose change sets a step off. */
    record: FoundRecord | null;
    /** Null when it only has to run without an error. */
    expected: Outcome | null;
}

export function outcomeOf(recording: Recording): Outcome {
    const { crash, outputs, target, calls } = recording;
    const plain = plainOf(recording);
    // Dataverse takes back what the run has written, and the caller gets nothing but the error.
    if (crash) return { error: plain(crash.message), values: [], calls: [] };
    return {
        error: null,
        values: [...outputs, ...target].map(({ name, text }) => ({ name, text: text === null ? null : plain(text) })),
        calls: calls
            .filter(({ message, error }) => !error && !/^(?:Retrieve|WhoAmI)/.test(message))
            .map(({ message, table }) => [message, table].filter(Boolean).join(" "))
            .sort(),
    };
}

export function isExpected(expected: Outcome | null, outcome: Outcome): boolean {
    if (!expected) return outcome.error === null;
    return (
        isSameText(expected.error, outcome.error) &&
        expected.calls.join("\n") === outcome.calls.join("\n") &&
        expected.values.length === outcome.values.length &&
        expected.values.every(({ name, text }) => outcome.values.some((each) => each.name === name && isSameText(each.text, text)))
    );
}

/** What a test case runs now, after the Custom API or the step may have changed. Null when the target is gone. */
export function orderOf(testCase: TestCase, targets: Target[]): (Prepared & { target: Target; typed: TypedInput[] }) | null {
    const target = targets.find((each) => idOf(each) === testCase.target);
    if (!target) return null;
    const typed = target.api ? fitInputs(target.api.fields, testCase.inputs) : testCase.inputs;
    return { target, typed, ...prepare(target, typed, testCase.record?.id ?? null) };
}

/** Records have other ids in every environment, so the cases belong to one. */
const keyOf = ({ address }: Environment, assembly: string) => `cases|${address}|${assembly}`;

export const loadCases = async (store: LocalStore, environment: Environment, assembly: string): Promise<TestCase[]> =>
    ((await store.get(keyOf(environment, assembly))) as TestCase[] | null | undefined) ?? [];

/** Changes what is saved now, which another window may have written. */
export async function changeCases(
    store: LocalStore,
    environment: Environment,
    assembly: string,
    change: (cases: TestCase[]) => TestCase[],
): Promise<TestCase[]> {
    const cases = change(await loadCases(store, environment, assembly));
    await store.set(keyOf(environment, assembly), cases);
    return cases;
}
