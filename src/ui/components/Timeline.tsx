/** When the code has called the environment, and how long it took. */
import { useState } from "react";
import type { Run } from "../../app/runStore";
import type { Call, Trace } from "../../core/recording";
import { nameOf } from "../../core/run";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { CallDetails } from "./ValuesPanel";

type Row = { kind: "call"; startMs: number; of: Call } | { kind: "trace"; startMs: number; of: Trace };

/** So that a loop with thousands of calls does not slow the window down. */
const MOST_ROWS = 200;

const TICKS = [0, 0.25, 0.5, 0.75];

export function Timeline({ run, onStep }: { run: Run; onStep: (step: number) => void }) {
    const m = useMessages();
    const { recording } = run;
    const { steps, calls, traces, crash } = recording;
    const total = Math.max(recording.durationMs, 1);
    const [selected, setSelected] = useState<Row["of"] | null>(null);
    const [isWhole, setWhole] = useState(false);
    const timeOf = (step: number | null) => (step === null ? undefined : steps[step]?.ms);
    const rows: Row[] = [
        ...calls.map((of): Row => ({ kind: "call", startMs: of.startMs, of })),
        // A trace has no time of its own, only its line has.
        ...traces.map((of): Row => ({ kind: "trace", startMs: timeOf(of.step) ?? total, of })),
    ].sort((a, b) => a.startMs - b.startMs);
    const placeOf = (step: number | null) => {
        const at = step === null ? undefined : steps[step];
        return at ? m.timeline.line(at.line, fileName(at.file)) : null;
    };
    const percent = (ms: number) => `${Math.min((ms / total) * 100, 100)}%`;
    const bar = (kind: "own" | "call", startMs: number, durationMs: number) => (
        <span className="track">
            <span className={`bar ${kind}`} style={{ left: percent(startMs), width: percent(durationMs) }} />
            <span className={startMs + durationMs > total * 0.8 ? "duration inside" : "duration"} style={{ left: percent(startMs + durationMs) }}>
                {m.ms(durationMs)}
            </span>
        </span>
    );
    const shown = isWhole ? rows : rows.slice(0, MOST_ROWS);
    return (
        <div className="timeline">
            <div className="line legend">
                <span className="key own">{m.timeline.own}</span>
                <span className="key call">{m.timeline.environment}</span>
            </div>
            <div className="time-row scale" aria-hidden="true">
                <span />
                <span className="track">
                    {TICKS.map((tick) => (
                        <span key={tick} className="duration" style={{ left: `${tick * 100}%` }}>
                            {m.ms(Math.round(total * tick))}
                        </span>
                    ))}
                </span>
            </div>
            <div className="time-rows" role="group" aria-label={m.timeline.table}>
                <div className="time-row">
                    <span className="row-text">
                        <span>{nameOf(run.target)}</span>
                    </span>
                    {bar("own", 0, recording.durationMs)}
                </div>
                {shown.map(({ kind, of }, index) => (
                    <button key={index} type="button" className="time-row sub" aria-pressed={of === selected} onClick={() => setSelected(of)}>
                        <span className="row-text">
                            <span>{kind === "call" ? [of.message, of.table].filter(Boolean).join(" ") : `${m.code.trace}: ${of.text}`}</span>
                            <span className="secondary">{placeOf(of.step)}</span>
                        </span>
                        {kind === "call" && bar("call", of.startMs, of.durationMs)}
                    </button>
                ))}
                {crash && (
                    <button
                        type="button"
                        className="time-row sub bad"
                        disabled={crash.origin.step === null}
                        onClick={() => crash.origin.step !== null && onStep(crash.origin.step)}
                    >
                        <span className="row-text">
                            <span>
                                <Icon name="close" size={13} /> {m.code.crash}
                            </span>
                            <span className="secondary">{[placeOf(crash.origin.step), crash.origin.type].filter(Boolean).join(", ")}</span>
                        </span>
                    </button>
                )}
            </div>
            {rows.length > shown.length && (
                <button type="button" className="button" onClick={() => setWhole(true)}>
                    {m.timeline.showAll(rows.length)}
                </button>
            )}
            <div className="time-details">
                {selected ? (
                    <>
                        {"message" in selected ? <CallDetails call={selected} /> : <pre>{selected.text}</pre>}
                        {selected.step !== null && (
                            <button type="button" className="button" onClick={() => selected.step !== null && onStep(selected.step)}>
                                <Icon name="code" />
                                {m.timeline.showLine}
                            </button>
                        )}
                    </>
                ) : (
                    rows.length > 0 && <p className="hint">{m.timeline.pick}</p>
                )}
            </div>
        </div>
    );
}
