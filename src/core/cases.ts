/** Test cases: inputs the user has saved, to run them again with every new build and to see whether the same comes of them. */
import { fitInputs, type TypedInput } from "./inputs";
import type { Input } from "./helper";
import type { Outcome } from "./outcome";
import type { Environment, LocalStore } from "./ports";
import type { FoundRecord } from "./records";
import { idOf, prepare, type Target } from "./run";
import { describeStep, type Trigger } from "./steps";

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
    step: Trigger | null;
}

export const caseTarget = (target: Target): CaseTarget => ({
    id: idOf(target),
    className: target.className,
    step: target.step && { message: target.step.message, table: target.step.table, stage: target.step.stage },
});

function findTarget(of: CaseTarget, targets: Target[]): Target | undefined {
    // Another message or table would make something else of the inputs.
    const alike = targets.filter(({ step }) => step?.message === of.step?.message && step?.table === of.step?.table);
    const ofClass = alike.filter(({ className }) => className === of.className);
    const anew = ofClass.filter(({ step }) => step?.stage === of.step?.stage);
    // Before the class had a step the user could only guess the stage.
    const only = [anew, of.id === of.className ? ofClass : []].find(({ length }) => length === 1);
    const found = alike.find((target) => idOf(target) === of.id) ?? only?.[0];
    if (found || !of.step || of.id !== of.className) return found;
    // It was saved before the class had a step, and there still is none.
    const own = targets.find((target) => idOf(target) === of.id);
    return own && { ...own, step: describeStep(of.className, of.step) };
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

/** Records have other ids in every environment, so the cases belong to one. The user has typed its address, with or without a slash at the end. */
const keyOf = ({ address }: Environment, assembly: string) => `cases|${address.toLowerCase().replace(/\/+$/, "")}|${assembly}`;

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
