/** The saved test cases, and what became of each with the build as it is now. */
import type { CaseState } from "../../app/caseStore";
import { tellDifferences, type KnownCase } from "../cases";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";
import { FailureNote, LoadState } from "./LoadState";
import { RemoveCase } from "./RemoveCase";

interface Props {
    store: CaseState;
    cases: KnownCase[];
    /** The one in view. */
    selected: KnownCase | null;
    isRunning: boolean;
    canRun: boolean;
    /** Source files of the project that are newer than the build. */
    changed: string[];
    onOpen: (known: KnownCase) => void;
    onRunAll: () => void;
}

function tell({ state }: KnownCase, m: Messages): string {
    if (state.kind === "failed") return state.failure.reason === "error" ? state.failure.message : m.problems[state.failure.reason];
    if (state.kind === "expected") return m.cases.asExpected;
    if (state.kind === "other") return m.cases.other(tellDifferences(state.differences, m));
    return m.cases[state.kind];
}

function Case({ known }: { known: KnownCase }) {
    const m = useMessages();
    const { kind } = known.state;
    const mark = kind === "expected" ? "good" : kind === "open" ? "" : "bad";
    return (
        <>
            <span className={`mark ${mark}`}>
                <Icon name={mark === "good" ? "check" : mark ? "close" : "save"} />
            </span>
            <span className="row-text">
                <span>{known.testCase.name}</span>
                <span className="secondary whole">{tell(known, m)}</span>
            </span>
        </>
    );
}

export function CaseList({ store, cases, selected, isRunning, canRun, changed, onOpen, onRunAll }: Props) {
    const m = useMessages();
    const isDone = cases.every(({ state }) => state.kind !== "open");
    const good = cases.filter(({ state }) => state.kind === "expected");
    const haveRun = cases.some(({ state }) => state.kind === "expected" || state.kind === "other");
    const newer = haveRun ? [...new Set([...changed, ...cases.flatMap((known) => known.newer)])] : [];
    return (
        <div className="stack tight" role="group" aria-label={m.cases.title}>
            <h2 className="label">{m.cases.title}</h2>
            <LoadState of={store.cases} onRetry={() => void store.load()} />
            {store.failure && <FailureNote of={store.failure} title={m.cases.notSaved} />}
            {store.cases.status === "ready" && !cases.length && <p className="hint">{m.cases.none}</p>}
            {newer.length > 0 && <p className="notice">{m.cases.isNewer(newer.join(", "))}</p>}
            {cases.map((known) =>
                known.order ? (
                    <button key={known.testCase.id} type="button" className="row" aria-pressed={known === selected} onClick={() => onOpen(known)}>
                        <Case known={known} />
                    </button>
                ) : (
                    <div key={known.testCase.id} className="case-gone">
                        <div className="line">
                            <Case known={known} />
                        </div>
                        {known.state.kind === "gone" && <RemoveCase name={known.testCase.name} onRemove={() => void store.remove(known.testCase.id)} />}
                    </div>
                ),
            )}
            {cases.length > 0 && (
                <div className="case-foot">
                    <button type="button" className="button" disabled={!canRun} onClick={onRunAll}>
                        <Icon name="play" />
                        {isRunning ? m.cases.running : m.cases.runAll}
                    </button>
                    <span className="secondary" aria-live="polite">
                        {isDone && !isRunning && m.cases.passed(good.length, cases.length)}
                    </span>
                </div>
            )}
        </div>
    );
}
