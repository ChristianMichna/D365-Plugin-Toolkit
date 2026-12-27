/** The test cases of the build that is open. The user saves them, and they stay on this computer. */
import { createStore, type StoreApi } from "zustand/vanilla";
import { changeCases, loadCases, type TestCase } from "../core/cases";
import type { LocalStore } from "../core/ports";
import { failureOf, type Failure, type Loadable } from "./loadable";
import type { WorkspaceState } from "./workspaceStore";

export interface CaseState {
    cases: Loadable<TestCase[]>;
    /** Why the last change was not saved. */
    failure: Failure | null;
    /** Those of the environment and the build in view. */
    load: () => Promise<void>;
    /** False when that did not work. */
    save: (testCase: Omit<TestCase, "id">) => Promise<boolean>;
    update: (id: string, changed: Partial<Omit<TestCase, "id">>) => Promise<boolean>;
    remove: (id: string) => Promise<boolean>;
}

export function createCaseStore(localStore: LocalStore, workspace: StoreApi<WorkspaceState>): StoreApi<CaseState> {
    /** What the cases belong to. */
    const owner = () => {
        const { place, build } = workspace.getState();
        const environment = place.status === "ready" ? place.value.environment : null;
        return environment && build.status === "ready" ? { environment, assembly: build.value.assembly } : null;
    };
    return createStore<CaseState>((set) => {
        const change = async (how: (cases: TestCase[]) => TestCase[]) => {
            const of = owner();
            if (!of) return false;
            try {
                set({ cases: { status: "ready", value: await changeCases(localStore, of.environment, of.assembly, how) }, failure: null });
                return true;
            } catch (error) {
                set({ failure: failureOf(error) });
                return false;
            }
        };
        return {
            cases: { status: "idle" },
            failure: null,
            async load() {
                const of = owner();
                set({ cases: { status: of ? "loading" : "idle" }, failure: null });
                if (!of) return;
                const cases = await loadCases(localStore, of.environment, of.assembly).then((value) => ({ status: "ready" as const, value }), failureOf);
                if (owner()?.assembly === of.assembly) set({ cases });
            },
            save: (testCase) => change((cases) => [...cases, { ...testCase, id: crypto.randomUUID() }]),
            update: (id, changed) => change((cases) => cases.map((each) => (each.id === id ? { ...each, ...changed } : each))),
            remove: (id) => change((cases) => cases.filter((each) => each.id !== id)),
        };
    });
}
