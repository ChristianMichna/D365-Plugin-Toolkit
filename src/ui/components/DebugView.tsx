/** A run on the computer of the user while it is on its way: where it waits, and how it goes on. */
import { useEffect, useState } from "react";
import type { DebugState, Place } from "../../app/debugStore";
import type { Resume } from "../../core/debug";
import { fileName } from "../file";
import { useMessages, type Messages } from "../i18n";
import { Icon, type IconName } from "./Icon";
import { RecordingView } from "./RecordingView";

/** The same keys as in Visual Studio. */
const ACTIONS: Array<{ how: Resume; icon: IconName; key: string; isShift?: boolean }> = [
    { how: "continue", icon: "play", key: "F5" },
    { how: "over", icon: "over", key: "F10" },
    { how: "into", icon: "into", key: "F11" },
    { how: "out", icon: "out", key: "F11", isShift: true },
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
function whyHere(place: Place | null, m: Messages["debug"]): string {
    const thrown = place?.thrown.at(-1);
    if (!thrown) return m.stoppedHint;
    const step = place?.recording.steps[thrown.step ?? -1];
    return m.thrown(thrown.type, thrown.message, step ? { line: step.line, file: fileName(step.file) } : null);
}

function Controls({ debug: { phase, place, resume, end } }: { debug: DebugState }) {
    const m = useMessages().debug;
    const isLong = useIsLong(phase === "running");
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
            if (ctrlKey || altKey || metaKey) return;
            const action = ACTIONS.find((each) => each.key === key && Boolean(each.isShift) === shiftKey);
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
    const next = place?.recording.steps[place.open[0]?.step ?? -1];
    const isWaiting = phase === "stopped" || (place !== null && !isLong);
    return (
        <section className="panel result" role="status">
            <span className={isWaiting ? "number warn" : "number"}>
                <Icon name={isWaiting ? "pause" : "play"} size={18} />
            </span>
            <div className="stack tight">
                <h1>{phase === "starting" ? m.starting : isWaiting ? (next ? m.stoppedAt(next.line, fileName(next.file)) : m.stopped) : m.running}</h1>
                <p className="hint">{phase === "starting" ? m.startingHint : isWaiting ? whyHere(place, m) : m.runningHint}</p>
            </div>
            <span className="pill good">
                <Icon name="undo" size={13} />
                {m.nothingStays}
            </span>
            <div className="line controls">
                {place &&
                    ACTIONS.map(({ how, icon, key, isShift }) => (
                        <button
                            key={how}
                            type="button"
                            className={how === "continue" ? "button primary" : "button"}
                            title={m.hints[how]}
                            onClick={() => resume(how)}
                        >
                            <Icon name={icon} />
                            {m.actions[how]} <kbd>{isShift ? `⇧${key}` : key}</kbd>
                        </button>
                    ))}
                <span className="space" />
                <button type="button" className="button" title={m.endHint} onClick={end}>
                    <Icon name="stop" />
                    {m.end} <kbd>⇧F5</kbd>
                </button>
            </div>
        </section>
    );
}

function Stopped({ debug, place }: { debug: DebugState; place: Place }) {
    const m = useMessages().debug;
    const { recording, open } = place;
    const next = open[0]?.step ?? recording.steps.length - 1;
    /** What the user looks at. It is the next line again after each stop. */
    const [viewed, setViewed] = useState({ step: next, at: place.number });
    const step = viewed.at === place.number ? viewed.step : next;
    const onStep = (step: number) => setViewed({ step, at: place.number });
    return (
        <RecordingView
            run={place}
            step={step}
            onStep={onStep}
            debug={debug}
            next={next}
            beside={
                <section className="stack tight" role="group" aria-label={m.openCalls}>
                    <h2>{m.openCalls}</h2>
                    {open.map(({ frame, step: at }) => (
                        <button
                            key={frame}
                            type="button"
                            className="open-call"
                            aria-pressed={recording.steps[step]?.frame === frame}
                            onClick={() => onStep(at)}
                        >
                            <span>{recording.steps[at]?.method}</span> <span className="secondary">{recording.steps[at]?.line}</span>
                        </button>
                    ))}
                </section>
            }
        >
            <Controls debug={debug} />
        </RecordingView>
    );
}

export function DebugView({ debug }: { debug: DebugState }) {
    if (debug.place) return <Stopped debug={debug} place={debug.place} />;
    return (
        <main className="run">
            <Controls debug={debug} />
        </main>
    );
}
