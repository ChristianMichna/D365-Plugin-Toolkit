/** What was recorded, as code or as a timeline, with the values beside it. */
import { useState, type ComponentProps, type ReactNode } from "react";
import type { Run } from "../../app/runStore";
import { useMessages } from "../i18n";
import { CodeView } from "./CodeView";
import { Timeline } from "./Timeline";
import { ValuesPanel } from "./ValuesPanel";

interface Props extends ComponentProps<typeof CodeView> {
    run: Pick<Run, "recording" | "sources" | "build" | "target">;
    /** Above the recording. */
    children: ReactNode;
    /** Above the values. */
    beside?: ReactNode;
}

export function RecordingView({ children, beside, ...of }: Props) {
    const m = useMessages();
    const { run, step, onStep } = of;
    const { recording } = run;
    const { steps } = recording;
    const [view, setView] = useState<"code" | "timeline">(steps.length ? "code" : "timeline");
    const segment = (each: "code" | "timeline") => (
        <button type="button" aria-pressed={view === each} disabled={each === "code" && !steps.length} onClick={() => setView(each)}>
            {m.result[each]}
        </button>
    );
    return (
        <>
            <main className="run">
                {children}
                <section className="panel recording">
                    <div className="segments" role="group" aria-label={m.result.view}>
                        {segment("code")}
                        {segment("timeline")}
                    </div>
                    {!steps.length && <p className="notice">{run.build.pdb ? m.result.noLines : m.result.noSteps}</p>}
                    {recording.skipped > 0 && <p className="notice">{m.result.skipped(recording.skipped)}</p>}
                    {recording.valuesUntil !== null && <p className="notice">{m.result.noValues(recording.valuesUntil + 1)}</p>}
                    {view === "code" ? (
                        <CodeView {...of} />
                    ) : (
                        <Timeline
                            run={run}
                            onStep={(number) => {
                                onStep(number);
                                setView("code");
                            }}
                        />
                    )}
                </section>
            </main>
            {view === "code" && steps.length > 0 && (
                <ValuesPanel recording={recording} step={step}>
                    {beside}
                </ValuesPanel>
            )}
        </>
    );
}
