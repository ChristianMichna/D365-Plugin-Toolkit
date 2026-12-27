import type { Failure, Loadable } from "../../app/loadable";
import { useMessages } from "../i18n";

/** What the tool says about itself needs no second sentence. */
const SAID = new Set<Failure["reason"]>(["timeLimit", "switching", "moved", "programEnded"]);

export function FailureNote({ of: { reason, message }, title, onRetry }: { of: Failure; title?: string; onRetry?: () => void }) {
    const m = useMessages();
    return (
        <div className="failure" role="alert">
            <div className="stack tight">
                {/* That one is not about the run. */}
                {title && reason !== "notEnded" && <strong>{title}</strong>}
                {reason !== "error" && <span>{m.problems[reason]}</span>}
                {!SAID.has(reason) && <span className="details">{message}</span>}
            </div>
            {onRetry && (
                <button type="button" className="button" onClick={onRetry}>
                    {m.retry}
                </button>
            )}
        </div>
    );
}

/** Says that something is on its way or why it failed. Shows nothing once it is there. */
export function LoadState({ of, busy, onRetry }: { of: Loadable<unknown>; busy?: string; onRetry?: () => void }) {
    const m = useMessages();
    if (of.status === "loading")
        return (
            <p className="hint" role="status">
                {busy ?? m.loading}
            </p>
        );
    return of.status === "failed" ? <FailureNote of={of} onRetry={onRetry} /> : null;
}
