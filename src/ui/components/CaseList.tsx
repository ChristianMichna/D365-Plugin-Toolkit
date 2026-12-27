/** The saved test cases, and what became of each with the build as it is now. */
import type { CaseState } from "../../app/caseStore";
import { tellOutcome, type KnownCase } from "../cases";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

interface Props {
    store: CaseState;
    cases: KnownCase[];
    /** The one with the inputs in view. */
    selected: KnownCase | null;
    isRunning: boolean;
    onOpen: (known: KnownCase) => void;
    onRunAll: () => void;
}

function tell({ state }: KnownCase, m: Messages): string {
    if (state.kind === "failed") return state.failure.reason === "error" ? state.failure.message : m.problems[state.failure.reason];
    if (state.kind === "expected") return m.cases.asExpected;
    if (state.kind === "other") return m.cases.other(tellOutcome(state.outcome, m));
    return m.cases[state.kind];
}

export function CaseList({ store, cases, selected, isRunning, onOpen, onRunAll }: Props) {
    const m = useMessages();
    const done = cases.filter(({ state }) => state.kind !== "open");
    const good = cases.filter(({ state }) => state.kind === "expected");
    return (
        <div className="stack tight" role="group" aria-label={m.cases.title}>
            <h2 className="label">{m.cases.title}</h2>
            <LoadState of={store.cases} onRetry={() => void store.load()} />
            {store.cases.status === "ready" && !cases.length && <p className="hint">{m.cases.none}</p>}
            {cases.map((known) => {
                const { testCase, state } = known;
                const mark = state.kind === "expected" ? "good" : state.kind === "open" ? "" : "bad";
                return (
                    <button
                        key={testCase.id}
                        type="button"
                        className="row"
                        aria-pressed={known === selected}
                        disabled={state.kind === "gone"}
                        onClick={() => onOpen(known)}
                    >
                        <span className={`mark ${mark}`}>
                            <Icon name={mark === "good" ? "check" : mark ? "close" : "save"} />
                        </span>
                        <span className="row-text">
                            <span>{testCase.name}</span>
                            <span className="secondary whole">{tell(known, m)}</span>
                        </span>
                    </button>
                );
            })}
            {cases.length > 0 && (
                <div className="case-foot">
                    <button type="button" className="button" disabled={isRunning} onClick={onRunAll}>
                        <Icon name="play" />
                        {isRunning ? m.cases.running : m.cases.runAll}
                    </button>
                    {done.length === cases.length && <span className="secondary">{m.cases.passed(good.length, cases.length)}</span>}
                </div>
            )}
        </div>
    );
}
