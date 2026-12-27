/** Saves the inputs in view as a test case, or tells of the one they belong to. */
import { useId, useState } from "react";
import type { CaseState } from "../../app/caseStore";
import { differencesOf, isIncomplete, type Outcome, type TestCase } from "../../core/cases";
import { tellOutcome, type KnownCase } from "../cases";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { FailureNote } from "./LoadState";
import { RemoveCase } from "./RemoveCase";

interface Props {
    store: CaseState;
    /** What there is to save. Null while the inputs are not complete. */
    order: Pick<TestCase, "of" | "inputs" | "record"> | null;
    /** Of these inputs with the build in view, if they have run. */
    outcome: Outcome | null;
    /** The case with these inputs, or the one the user has opened and changed since. */
    known: KnownCase | null;
    isChanged: boolean;
    names: string[];
    /** Opens the recording behind the outcome, when there is one that is not in view. */
    onShowRun: (() => void) | null;
}

interface NewCaseProps extends Pick<Props, "store" | "outcome" | "names"> {
    order: NonNullable<Props["order"]>;
    onDone: () => void;
}

function NewCase({ store, order, outcome, names, onDone }: NewCaseProps) {
    const messages = useMessages();
    const { cases: m } = messages;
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
                    aria-invalid={isTaken}
                    aria-describedby={isTaken ? id : undefined}
                    placeholder={m.example}
                    onChange={({ target }) => setName(target.value)}
                />
            </label>
            {isTaken && (
                <p id={id} className="problem">
                    {m.taken}
                </p>
            )}
            {outcome ? (
                <>
                    <label className="line">
                        <input type="checkbox" checked={isWanted} onChange={({ target }) => setWanted(target.checked)} />
                        <span>
                            {m.expectThis} <span className="technical">{tellOutcome(outcome, messages)}</span>
                        </span>
                    </label>
                    <p className="hint">{m.whatCounts}</p>
                    {isIncomplete(outcome) && <p className="notice">{m.incomplete}</p>}
                </>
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

interface SavedCaseProps extends Pick<Props, "store" | "order" | "outcome" | "isChanged" | "onShowRun"> {
    testCase: TestCase;
    onNew: () => void;
}

function SavedCase({ store, order, outcome, testCase, isChanged, onShowRun, onNew }: SavedCaseProps) {
    const messages = useMessages();
    const { cases: m } = messages;
    const { id, name, expected } = testCase;
    const isOther = outcome !== null && differencesOf(expected, outcome).length > 0;
    const canExpect = !isChanged && outcome !== null && (isOther || !expected);
    return (
        <div className="line wrap">
            <div className="stack tight space">
                <strong>{isChanged ? m.isChanged(name) : m.isCase(name)}</strong>
                <span className="secondary">
                    {m.expected} {tellOutcome(expected, messages)}
                </span>
                {expected && isIncomplete(expected) && <span className="secondary">{m.incomplete}</span>}
                {canExpect && onShowRun && (
                    <span className="secondary">
                        {m.got} {tellOutcome(outcome, messages)}
                    </span>
                )}
            </div>
            {!isChanged && outcome && (
                <span className={isOther ? "pill bad" : "pill good"}>
                    <Icon name={isOther ? "close" : "check"} size={13} />
                    {isOther ? m.notExpected : m.asExpected}
                </span>
            )}
            {!isChanged && onShowRun && (
                <button type="button" className="button" onClick={onShowRun}>
                    {m.showRun}
                </button>
            )}
            {canExpect && (
                <button type="button" className="button" onClick={() => void store.update(id, { expected: outcome })}>
                    {m.expectNow}
                </button>
            )}
            {isChanged && order && (
                <>
                    <button type="button" className="button" onClick={onNew}>
                        <Icon name="save" />
                        {m.save}
                    </button>
                    <button type="button" className="button" onClick={() => void store.update(id, order)}>
                        {m.replace(name)}
                    </button>
                </>
            )}
            <RemoveCase name={name} onRemove={() => void store.remove(id)} />
        </div>
    );
}

export function CaseBox({ known, order, ...props }: Props) {
    const { cases: m } = useMessages();
    const [isNaming, setNaming] = useState(false);
    const { store } = props;
    if (!known && !order) return null;
    return (
        <section className="panel case-box" aria-label={m.one}>
            {store.failure && <FailureNote of={store.failure} title={m.notSaved} />}
            {isNaming && order ? (
                <NewCase {...props} order={order} onDone={() => setNaming(false)} />
            ) : known ? (
                <SavedCase {...props} order={order} testCase={known.testCase} onNew={() => setNaming(true)} />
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
