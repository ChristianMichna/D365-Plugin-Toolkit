/** What a record holds. */
import { useState } from "react";
import type { RecordValues } from "../../core/change";
import { useMessages } from "../i18n";
import type { Query } from "../query";
import { LoadState } from "./LoadState";

interface Props {
    values: Query<RecordValues>;
    /** Columns among the changes. */
    changed: string[];
    /** Whether the change can set it. */
    canChange: (name: string) => boolean;
    onChange: (name: string) => void;
}

export function RecordPanel({ values: { answer, askAgain }, changed, canChange, onChange }: Props) {
    const m = useMessages().records;
    const [text, setText] = useState("");
    const wanted = text.trim().toLowerCase();
    if (answer.status !== "ready") return <LoadState of={answer} onRetry={askAgain} />;
    const found = answer.value.filled.filter((each) => each.name.includes(wanted) || each.text.toLowerCase().includes(wanted));
    return (
        <>
            <input
                type="search"
                className="field"
                aria-label={m.searchValue}
                placeholder={m.searchValue}
                value={text}
                onChange={({ target }) => setText(target.value)}
            />
            <ul className="plain columns">
                {found.map(({ name, text }) => {
                    const cells = (
                        <>
                            <span className="hint">{name}</span>
                            <span className="shown">{text}</span>
                        </>
                    );
                    return (
                        <li key={name}>
                            {canChange(name) ? (
                                <button type="button" className="row" aria-pressed={changed.includes(name)} onClick={() => onChange(name)}>
                                    {cells}
                                </button>
                            ) : (
                                <div className="row">{cells}</div>
                            )}
                        </li>
                    );
                })}
            </ul>
            {!found.length && <p className="hint">{m.nothing}</p>}
            <p className="hint">
                {answer.value.filled.some(({ name }) => canChange(name)) && m.clickToChange} {m.emptyHidden}
            </p>
        </>
    );
}
