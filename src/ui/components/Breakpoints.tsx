/** Where the next run on the computer of the user stops, and the button that starts it. */
import type { DebugState } from "../../app/debugStore";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";

export function DebugButton({ debug, isDisabled = false, onClick }: { debug: DebugState; isDisabled?: boolean; onClick: () => void }) {
    const m = useMessages().debug;
    return (
        <button
            type="button"
            className="button large"
            title={debug.phase === "off" ? undefined : m.oneAtATime}
            disabled={isDisabled || debug.phase !== "off"}
            onClick={onClick}
        >
            <span className="dot" />
            {m.start}
        </button>
    );
}

export function Breakpoints({ debug: { breakpoints, toggle } }: { debug: DebugState }) {
    const m = useMessages().debug;
    if (!breakpoints.length) return <p className="hint">{m.firstLine}</p>;
    return (
        <div className="line wrap" role="group" aria-label={m.breakpoints}>
            <span className="hint">{m.breakpoints}</span>
            {breakpoints.map((each) => (
                <span key={`${each.file} ${each.line}`} className="pill">
                    <span className="dot" />
                    {m.at(fileName(each.file), each.line)}
                    <button type="button" aria-label={m.remove(fileName(each.file), each.line)} onClick={() => toggle(each)}>
                        <Icon name="close" size={12} />
                    </button>
                </span>
            ))}
        </div>
    );
}
