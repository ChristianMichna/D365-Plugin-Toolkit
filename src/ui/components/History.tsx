/** The earlier runs of a class in this window. */
import type { Run } from "../../app/runStore";
import { useMessages } from "../i18n";

interface Props {
    /** The newest first. */
    runs: Run[];
    shown: Run | null;
    /** Those the one in view can be compared with. */
    earlier: Run[];
    onShow: (run: Run) => void;
    onCompare: (run: Run) => void;
}

export function History({ runs, shown, earlier, onShow, onCompare }: Props) {
    const m = useMessages();
    return (
        <div className="history" role="group" aria-label={m.list.runs}>
            {runs.map((run) => {
                const { crash, steps } = run.recording;
                const what = run.call
                    ? m.capture.with(m.exactTime(run.call.at))
                    : [run.record?.name, ...run.inputs.map(({ name, value, recordName }) => value && `${name}: ${recordName ?? value}`)];
                return (
                    <div key={run.id} className="line">
                        <button type="button" className="row" aria-pressed={run === shown} onClick={() => onShow(run)}>
                            <span className={crash ? "light bad" : "light good"} />
                            <span className="row-text">
                                <span>{crash ? m.list.crashed(steps[crash.origin.step ?? -1]?.line ?? null) : m.list.succeeded(run.keep)}</span>
                                <span className="secondary">{typeof what === "string" ? what : what.filter(Boolean).join(", ")}</span>
                            </span>
                            <span className="secondary">{m.exactTime(run.at)}</span>
                        </button>
                        {earlier.includes(run) && (
                            <button type="button" className="button" onClick={() => onCompare(run)}>
                                {m.compare.open}
                            </button>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
