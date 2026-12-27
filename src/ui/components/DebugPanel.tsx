/** A run on the computer of the user while it is on its way: where it waits, and how it goes on. */
import { useEffect, useState, type ReactNode } from "react";
import type { DebugState, Place } from "../../app/debugStore";
import type { Resume } from "../../core/debug";
import { fileName } from "../file";
import { useMessages, type Messages } from "../i18n";
import { Icon, type IconName } from "./Icon";
import type { OpenRecordPage } from "./OpenRecord";
import { MoveButtons, Outcome, Recorded } from "./Recorded";

/** The same keys as in Visual Studio. */
const KEYS: Array<{ how: Resume; key: string; isShift?: boolean }> = [
    { how: "continue", key: "F5" },
    { how: "over", key: "F10" },
    { how: "into", key: "F11" },
    { how: "out", key: "F11", isShift: true },
];

const WAYS: Array<{ how: Resume; icon: IconName; key: string }> = [
    { how: "into", icon: "into", key: "F11" },
    { how: "out", icon: "out", key: "⇧F11" },
    { how: "continue", icon: "play", key: "F5" },
];

/** Going on takes a moment most of the time. Only when it takes longer the window says so, otherwise it would flicker with every line. */
const PATIENCE_MS = 400;

function useIsLong(isRunning: boolean): boolean {
    const [isLong, setLong] = useState(false);
    useEffect(() => {
        if (!isRunning) return;
        const timer = setTimeout(() => setLong(true), PATIENCE_MS);
        return () => {
            clearTimeout(timer);
            setLong(false);
        };
    }, [isRunning]);
    return isLong;
}

/** An exception leads to another place than the next line, so it is named. */
function whyHere(place: Place, m: Messages["debug"]): string {
    const thrown = place.thrown.at(-1);
    if (!thrown) return m.stoppedHint;
    const step = place.recording.steps[thrown.step ?? -1];
    return m.thrown(thrown.type, thrown.message, step ? { line: step.line, file: fileName(step.file) } : null);
}

function OpenCalls({ recording, open, step, onStep }: Pick<Place, "recording" | "open"> & { step: number; onStep: (step: number) => void }) {
    const m = useMessages().debug;
    return (
        <div className="files" role="group" aria-label={m.openCalls}>
            {open.toReversed().map(({ frame, step: at }) => (
                <button key={frame} type="button" aria-pressed={recording.steps[step]?.frame === frame} onClick={() => onStep(at)}>
                    {recording.steps[at]?.method} <span className="secondary">{recording.steps[at]?.line}</span>
                </button>
            ))}
        </div>
    );
}

interface Props {
    className: string;
    debug: DebugState;
    /** The user has entered something else since. */
    isStale: boolean;
    onOpenRecord: OpenRecordPage;
    /** As long as there is nothing to see of the run. */
    children: ReactNode;
}

export function DebugPanel({ className, debug, isStale, onOpenRecord, children }: Props) {
    const messages = useMessages();
    const { debug: m } = messages;
    const { phase, place, resume, end } = debug;
    const isLong = useIsLong(phase === "running");
    /** What the user looks at. It is the next line again after each stop. */
    const [viewed, setViewed] = useState({ step: 0, at: -1 });
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
            if (ctrlKey || altKey || metaKey) return;
            const action = KEYS.find((each) => each.key === key && Boolean(each.isShift) === shiftKey);
            const isEnd = key === "F5" && shiftKey;
            if (!action && !isEnd) return;
            // Not a new page or the whole screen.
            event.preventDefault();
            if (isEnd) end();
            else if (action) resume(action.how);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [resume, end]);
    const ending = (
        <button type="button" className="button" title={`${m.endHint} (⇧F5)`} onClick={end}>
            <Icon name="stop" />
            {m.end}
        </button>
    );
    if (!place)
        return (
            <>
                <Outcome tone="busy" title={phase === "starting" ? m.starting : m.running} actions={ending}>
                    <p className="hint">{phase === "starting" ? m.startingHint : m.runningHint}</p>
                </Outcome>
                {children}
            </>
        );
    const { recording, sources, open, number } = place;
    const next = open[0]?.step ?? recording.steps.length - 1;
    const at = recording.steps[next];
    const step = viewed.at === number ? viewed.step : next;
    const setStep = (step: number) => setViewed({ step, at: number });
    const isWaiting = phase === "stopped" || !isLong;
    return (
        <Recorded
            className={className}
            recording={recording}
            sources={sources}
            run={null}
            open={open}
            step={step}
            onStep={setStep}
            debug={debug}
            onOpenRecord={onOpenRecord}
        >
            {(onMove) => (
                <>
                    <Outcome
                        tone={isWaiting ? "warn" : "busy"}
                        title={!isWaiting ? m.running : at ? m.stoppedAt(at.line, fileName(at.file)) : m.stopped}
                        actions={
                            <>
                                <MoveButtons onMove={onMove} isBusy={!isWaiting} onForward={() => (step === next ? resume("over") : onMove(1))} />
                                {WAYS.map(({ how, icon, key }) => (
                                    <button
                                        key={how}
                                        type="button"
                                        className={how === "continue" ? "button primary" : "button"}
                                        title={`${m.hints[how]} (${key})`}
                                        disabled={!isWaiting}
                                        onClick={() => resume(how)}
                                    >
                                        <Icon name={icon} />
                                        {m.actions[how]}
                                    </button>
                                ))}
                                {ending}
                            </>
                        }
                    >
                        {isStale && <p className="stale">{m.isStale}</p>}
                        <p className="hint">{isWaiting ? whyHere(place, m) : m.runningHint}</p>
                    </Outcome>
                    {open.length > 1 && <OpenCalls recording={recording} open={open} step={step} onStep={setStep} />}
                </>
            )}
        </Recorded>
    );
}
