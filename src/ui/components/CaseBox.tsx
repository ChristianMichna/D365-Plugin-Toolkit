/** Saves the inputs in view as a test case, or tells of the one they belong to. */
import { useId, useState } from "react";
import type { CaseState } from "../../app/caseStore";
import { isExpected, type Outcome, type TestCase } from "../../core/cases";
import { tellOutcome, type KnownCase } from "../cases";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { FailureNote } from "./LoadState";

interface Props {
    store: CaseState;
    /** What there is to save. */
    order: Pick<TestCase, "target" | "className" | "inputs" | "record">;
    /** Of these inputs with the build in view, if they have run. */
    outcome: Outcome | null;
    /** The case with these inputs. */
    known: KnownCase | null;
    names: string[];
    /** Opens the recording behind the outcome, when there is one that is not in view. */
    onShowRun: (() => void) | null;
}

function NewCase({ store, order, outcome, names, onDone }: Omit<Props, "known" | "onShowRun"> & { onDone: () => void }) {
    const { cases: m, ...messages } = useMessages();
    const [name, setName] = useState("");
    /** An error is rarely what the user wants to keep. */
    const [isWanted, setWanted] = useState(outcome?.error === null);
    const id = useId();
    const isTaken = names.includes(name.trim());
    return (
        <form
            className="stack"
            onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim() || isTaken) return;
                void store.save({ ...order, name: name.trim(), expected: isWanted ? outcome : null }).then((isSaved) => isSaved && onDone());
            }}
        >
            <label className="stack tight">
                <strong>{m.name}</strong>
                <input
                    className="field"
                    value={name}
                    autoFocus
                    aria-describedby={id}
                    placeholder={m.example}
                    onChange={({ target }) => setName(target.value)}
                />
            </label>
            <p id={id} className="problem" hidden={!isTaken}>
                {m.taken}
            </p>
            {outcome ? (
                <label className="line">
                    <input type="checkbox" checked={isWanted} onChange={({ target }) => setWanted(target.checked)} />
                    <span>
                        {m.expectThis} <span className="technical">{tellOutcome(outcome, { cases: m, ...messages })}</span>
                    </span>
                </label>
            ) : (
                <p className="hint">{m.expectLater}</p>
            )}
            <div className="line">
                <button type="submit" className="button primary" disabled={!name.trim() || isTaken}>
                    {m.saveNow}
                </button>
                <button type="button" className="button" onClick={onDone}>
                    {m.cancel}
                </button>
            </div>
        </form>
    );
}

export function CaseBox({ known, onShowRun, ...props }: Props) {
    const messages = useMessages();
    const { cases: m } = messages;
    const [isNaming, setNaming] = useState(false);
    const [isRemoving, setRemoving] = useState(false);
    const { store, outcome } = props;
    const { testCase } = known ?? {};
    const isOther = testCase && outcome && !isExpected(testCase.expected, outcome);
    const canExpect = testCase && outcome && (isOther || !testCase.expected);
    return (
        <section className="panel case-box" aria-label={m.one}>
            {store.failure && <FailureNote of={store.failure} title={m.notSaved} />}
            {testCase ? (
                <div className="line wrap">
                    <div className="stack tight space">
                        <strong>{m.isCase(testCase.name)}</strong>
                        <span className="secondary">
                            {m.expected} {tellOutcome(testCase.expected, messages)}
                        </span>
                        {canExpect && onShowRun && (
                            <span className="secondary">
                                {m.got} {tellOutcome(outcome, messages)}
                            </span>
                        )}
                    </div>
                    {outcome && (
                        <span className={isOther ? "pill bad" : "pill good"}>
                            <Icon name={isOther ? "close" : "check"} size={13} />
                            {isOther ? m.notExpected : m.asExpected}
                        </span>
                    )}
                    {onShowRun && (
                        <button type="button" className="button" onClick={onShowRun}>
                            {m.showRun}
                        </button>
                    )}
                    {canExpect && (
                        <button type="button" className="button" onClick={() => void store.expect(testCase.id, outcome)}>
                            {m.expectNow}
                        </button>
                    )}
                    <button
                        type="button"
                        className="button"
                        onBlur={() => setRemoving(false)}
                        onClick={() => (isRemoving ? void store.remove(testCase.id) : setRemoving(true))}
                    >
                        <Icon name="trash" />
                        {isRemoving ? m.removeNow : m.remove}
                    </button>
                </div>
            ) : isNaming ? (
                <NewCase {...props} onDone={() => setNaming(false)} />
            ) : (
                <div className="line">
                    <button type="button" className="button" onClick={() => setNaming(true)}>
                        <Icon name="save" />
                        {m.save}
                    </button>
                    <span className="hint">{m.saveHint}</span>
                </div>
            )}
        </section>
    );
}
