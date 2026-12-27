/** Deletes a test case. It cannot be undone, so it takes a second click. */
import { useState } from "react";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";

export function RemoveCase({ name, onRemove }: { name: string; onRemove: () => void }) {
    const { cases: m } = useMessages();
    const [isAsked, setAsked] = useState(false);
    const label = isAsked ? m.removeNow : m.remove;
    return (
        <button
            type="button"
            className="button"
            aria-label={`${label}: ${name}`}
            // A key that is held is no answer either.
            onKeyDown={(event) => event.repeat && event.preventDefault()}
            onBlur={() => setAsked(false)}
            onClick={({ detail }) => {
                if (!isAsked) setAsked(true);
                // The second half of a double-click is no answer.
                else if (detail < 2) onRemove();
            }}
        >
            <Icon name="trash" />
            {label}
        </button>
    );
}
