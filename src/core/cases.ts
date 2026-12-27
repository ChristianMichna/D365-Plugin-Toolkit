/** Test cases: inputs the user has saved, to run them again with every new build and to see whether the same comes of them. */
import { plainOf } from "./compare";
import { fitInputs, type TypedInput } from "./inputs";
import type { Input } from "./helper";
import { isSameText } from "./matching";
import type { Environment, LocalStore } from "./ports";
import type { Recording } from "./recording";
import type { FoundRecord } from "./records";
import { idOf, prepare, type Target } from "./run";
import type { PluginStep } from "./steps";

/** Something that came of a run. */
export interface Fact {
    name: string;
    type: string | null;
    /** Null for a column that was removed. */
    text: string | null;
}

/** What a run comes to. The ids of new records and all dates have the same name in every run, because they are other ones each time. */
export interface Outcome {
    /** What Dataverse would show, or null without an error. */
    error: string | null;
    /** The outputs, and the columns of the Target a step has changed. */
    values: Fact[];
    /** Calls that do more than read, such as "Create task", each with its request. */
    calls: Fact[];
}

export interface TestCase {
    id: string;
    name: string;
    of: CaseTarget;
    /** As the user has entered them. */
    inputs: TypedInput[];
    /** The one whose change sets a step off. */
    record: FoundRecord | null;
    /** Null when it only has to run without an error. */
    expected: Outcome | null;
}

/** What a test case runs, so that it is found again after it was registered anew. */
interface CaseTarget {
    /** See `idOf`. */
    id: string;
    className: string;
    step: Pick<PluginStep, "message" | "table" | "stage"> | null;
}

export const caseTarget = (target: Target): CaseTarget => ({
    id: idOf(target),
    className: target.className,
    step: target.step && { message: target.step.message, table: target.step.table, stage: target.step.stage },
});

function findTarget(of: CaseTarget, targets: Target[]): Target | undefined {
    // Another message or table would make something else of the inputs.
    const alike = targets.filter(({ step }) => step?.message === of.step?.message && step?.table === of.step?.table);
    const anew = alike.filter(({ className, step }) => className === of.className && step?.stage === of.step?.stage);
    return alike.find((target) => idOf(target) === of.id) ?? (anew.length === 1 ? anew[0] : undefined);
}

export const ANY_DATE = "<date>";
/** The way the helper writes them, and the one of ISO 8601. */
const DATE = /(?<![\w-])\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?(?:Z| UTC|[+-]\d\d:\d\d)?(?![\w-])/g;

export function outcomeOf(recording: Recording): Outcome {
    const { crash, outputs, target, calls } = recording;
    const nameRecords = plainOf(recording);
    const plain = (text: string) => nameRecords(text).replace(DATE, ANY_DATE);
    // Dataverse takes back what the run has written, and the caller gets nothing but the error.
    if (crash) return { error: plain(crash.message), values: [], calls: [] };
    return {
        error: null,
        values: [...outputs, ...target].map(({ name, type, text }) => ({ name, type, text: text === null ? null : plain(text) })),
        calls: calls
            .filter(({ message, error }) => !error && !/^(?:Retrieve|WhoAmI)/.test(message))
            .map(({ message, table, request }) => ({ name: [message, table].filter(Boolean).join(" "), type: null, text: plain(request) })),
    };
}

/** Whether the recording holds less than the code has written: not the values inside an ExecuteMultiple, and only the beginning of long texts and lists. */
export const isIncomplete = ({ values, calls }: Outcome): boolean =>
    calls.some(({ name }) => /^Execute(?:Multiple|Transaction)/.test(name)) || [...values, ...calls].some(({ text }) => text?.includes("…"));

/** Something that did not come out as expected. Null on the side that does not have it. */
export interface Difference {
    kind: "error" | "value" | "call";
    expected: Fact | null;
    got: Fact | null;
}

const isSame = (one: Fact, other: Fact) => one.name === other.name && one.type === other.type && isSameText(one.text, other.text);

/** @param expected Null when there only has to be no error. */
export function differencesOf(expected: Outcome | null, outcome: Outcome): Difference[] {
    const errorIn = ({ error }: Outcome): Fact[] => (error === null ? [] : [{ name: "", type: null, text: error }]);
    /** Those that are the same belong together, and of the others those with the same name. */
    const compare = (kind: Difference["kind"], wanted: Fact[], all: Fact[]): Difference[] => {
        const got = [...all];
        const take = (matches: (fact: Fact) => boolean): Fact | null => {
            const index = got.findIndex(matches);
            return index < 0 ? null : (got.splice(index, 1)[0] ?? null);
        };
        const open = wanted.filter((fact) => !take((each) => isSame(fact, each)));
        const changed = open.map((fact): Difference => ({ kind, expected: fact, got: take(({ name }) => name === fact.name) }));
        return [...changed, ...got.map((fact): Difference => ({ kind, expected: null, got: fact }))];
    };
    const errors = compare("error", expected ? errorIn(expected) : [], errorIn(outcome));
    // After an error nothing else can be there.
    if (errors.length || !expected) return errors;
    return [...compare("value", expected.values, outcome.values), ...compare("call", expected.calls, outcome.calls)];
}

export interface CaseOrder {
    target: Target;
    /** For the form. */
    typed: TypedInput[];
    /** For the helper. */
    inputs: Input[];
    /** False when the Custom API or the step takes something else now. */
    isFit: boolean;
}

/** What a test case runs now. Null when that is gone. */
export function orderOf({ of, inputs, record }: TestCase, targets: Target[]): CaseOrder | null {
    const target = findTarget(of, targets);
    if (!target) return null;
    const typed = target.api ? fitInputs(target.api.fields, inputs) : inputs;
    const prepared = prepare(target, typed, record?.id ?? null);
    const isLost = inputs.some((input) => !typed.includes(input) && (input.value?.trim() || input.items?.length));
    return { target, typed, inputs: prepared.inputs, isFit: !isLost && !Object.keys(prepared.problems).length };
}

/** Records have other ids in every environment, so the cases belong to one. */
const keyOf = ({ address }: Environment, assembly: string) => `cases|${address}|${assembly}`;

export const loadCases = async (store: Pick<LocalStore, "get">, environment: Environment, assembly: string): Promise<TestCase[]> =>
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
