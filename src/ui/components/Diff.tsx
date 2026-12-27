import type { ChangedLine } from "../../core/matching";
import { diffRows } from "../diff";
import { Line } from "./CodeView";

const SIGNS = { same: "", gone: "−", new: "+" };

/** What has gone from a text, and what is new in it. */
export function Diff({ label, changes, after, isCode = false }: { label: string; changes: ChangedLine[]; after: string[]; isCode?: boolean }) {
    return (
        <ol className="code diff" aria-label={label}>
            {diffRows(changes, after).map((row, index) =>
                row ? (
                    <li key={index} className={row.kind}>
                        <span className="line-number off">
                            {row.line} {SIGNS[row.kind]}
                        </span>
                        <span className="line-text">
                            <code>{isCode ? <Line text={row.text} /> : row.text}</code>
                        </span>
                    </li>
                ) : (
                    <li key={index} className="gap" aria-hidden="true">
                        …
                    </li>
                ),
            )}
        </ol>
    );
}
