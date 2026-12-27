/** Waits for the next real call of a step, and shows the ones Dataverse has recorded. */
import { useEffect } from "react";
import type { CaptureState } from "../../app/captureStore";
import type { RealCall } from "../../core/capture";
import type { PluginStep } from "../../core/steps";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { FailureNote, LoadState } from "./LoadState";

interface Props {
    step: PluginStep;
    environment: string;
    capture: CaptureState;
    /** The one to run. */
    call: RealCall | null;
    /** Null for the newest. */
    onCall: (call: RealCall | null) => void;
}

export function CallPicker({ step, environment, capture, call, onCall }: Props) {
    const messages = useMessages();
    const { capture: m } = messages;
    const { calls, phase, isBack, isOver, failure, open, wait, stop } = capture;
    const { id } = step;
    useEffect(() => {
        if (id) void open(id);
        return stop;
    }, [id, open, stop]);
    const recorded = calls.status === "ready" ? calls.value : [];
    return (
        <>
            <section className="stack" aria-label={m.waitTitle}>
                {phase === "waiting" ? (
                    <div className="line wrap" role="status">
                        <div className="stack tight space">
                            <strong>{m.waiting(messages.step.on(step.message, step.table))}</strong>
                            <span className="hint">{m.waitingHint}</span>
                        </div>
                        <button type="button" className="button" onClick={stop}>
                            {m.stop}
                        </button>
                    </div>
                ) : (
                    <>
                        <p className="hint">{m.about(environment)}</p>
                        <button
                            type="button"
                            className="button"
                            disabled={phase !== "off" || !step.isActive}
                            onClick={() => {
                                onCall(null);
                                void wait();
                            }}
                        >
                            {phase === "starting" ? m.starting : phase === "ending" ? m.ending : m.wait}
                        </button>
                    </>
                )}
                {isBack && <p className="hint">{m.isBack}</p>}
                {failure && <FailureNote of={failure} title={m.failed} />}
                {isOver && <p className="notice">{m.isOver}</p>}
            </section>
            <section className="stack tight" role="group" aria-label={m.calls}>
                <strong>{m.calls}</strong>
                <LoadState of={calls} onRetry={() => id && void open(id)} />
                {calls.status === "ready" && !recorded.length && <p className="hint">{m.none}</p>}
                {recorded.map((each) => (
                    <button key={each.id} type="button" className="choice" aria-pressed={each.id === call?.id} onClick={() => onCall(each)}>
                        <Icon name={each.error === null ? "check" : "close"} size={18} />
                        <span>
                            <strong>
                                {messages.exactTime(each.at)}, {messages.step.on(each.message, each.table)}
                            </strong>
                            <span className="hint">{each.error ?? m.completed}</span>
                        </span>
                    </button>
                ))}
            </section>
        </>
    );
}
