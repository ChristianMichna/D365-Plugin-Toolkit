/** The code of a recording with the way through it, for a run that has ended and for one that waits. */
import { useState, type ReactNode } from "react";
import type { DebugState, Place } from "../../app/debugStore";
import type { Run } from "../../app/runStore";
import type { Recording } from "../../core/recording";
import type { Source } from "../../core/run";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { CodeView } from "./CodeView";
import { Details, type Tab } from "./Details";
import { Icon } from "./Icon";
import type { OpenRecordPage } from "./OpenRecord";

export type Sources = Record<string, Source>;

export const isBracket = (line: string | undefined) => /^\s*[{}]\s*$/.test(line ?? "");

/** The next step in a direction whose line does something. The same one when there is none. */
function move({ steps }: Recording, sources: Sources, step: number, by: 1 | -1): number {
    for (let next = step + by; next >= 0 && next < steps.length; next += by) {
        const { file, line } = steps[next] ?? { file: "", line: 0 };
        if (!isBracket(sources[file]?.lines[line - 1])) return next;
    }
    return step;
}

interface CodeProps {
    className: string;
    recording: Recording;
    sources: Sources;
    /** Null while it is still on its way. */
    run: Run | null;
    open: Place["open"];
    step: number | null;
    onStep: (step: number) => void;
    debug: DebugState;
    onOpenRecord: OpenRecordPage;
    /** The buttons that go through the code. */
    children: (onMove: (by: 1 | -1) => void) => ReactNode;
}

/** The code of a recording, and below it what is known at the line in view. */
export function Recorded({ className, recording, sources, run, open, step, onStep, debug, onOpenRecord, children }: CodeProps) {
    const m = useMessages();
    const { steps, crash, skipped, valuesUntil } = recording;
    const isOver = run !== null;
    const [tab, setTab] = useState<Tab>(isOver && !crash ? "changes" : "variables");
    const file = steps[step ?? -1]?.file;
    const files = [...new Set(steps.map((each) => each.file))];
    const look = (next: number) => {
        // What came of the run stays the same on every line, but who goes through them wants to see the values.
        if (tab === "changes") setTab("variables");
        onStep(next);
    };
    const onMove = (by: 1 | -1) => {
        if (step !== null) look(move(recording, sources, step, by));
    };
    return (
        <>
            {children(onMove)}
            {isOver && !steps.length && <p className="notice">{run.build.pdb ? m.result.noLines : m.result.noSteps}</p>}
            {skipped > 0 && <p className="notice">{m.result.skipped(skipped)}</p>}
            {valuesUntil !== null && <p className="notice">{m.result.noValues(valuesUntil + 1)}</p>}
            {file !== undefined && sources[file]?.isNewer && <p className="notice">{m.code.isNewer}</p>}
            {files.length > 1 && (
                <div className="files" role="group" aria-label={m.code.files}>
                    {files.map((each) => (
                        <button key={each} type="button" aria-pressed={each === file} onClick={() => look(steps.findIndex((at) => at.file === each))}>
                            {fileName(each)}
                        </button>
                    ))}
                </div>
            )}
            {file !== undefined && (
                <CodeView
                    key={file}
                    className={className}
                    file={file}
                    source={sources[file] ?? null}
                    recording={recording}
                    step={step}
                    open={open}
                    onStep={look}
                    onMove={onMove}
                    debug={debug}
                />
            )}
            <Details
                run={run}
                recording={recording}
                step={step}
                isBefore={open.some(({ step: at }) => at === step)}
                tab={tab}
                onTab={setTab}
                onStep={onStep}
                onOpenRecord={onOpenRecord}
            />
        </>
    );
}

interface OutcomeProps {
    tone: "idle" | "busy" | "good" | "bad" | "warn";
    title: string;
    children?: ReactNode;
    /** What the user can do from here. */
    actions?: ReactNode;
}

export const Outcome = ({ tone, title, children, actions }: OutcomeProps) => (
    <div className="outcome">
        <div className="outcome-text" role="status">
            <span className={`light ${tone}`} />
            <div>
                <h2>{title}</h2>
                {children}
            </div>
        </div>
        {actions && <div className="line wrap">{actions}</div>}
    </div>
);

interface MoveProps {
    onMove: (by: 1 | -1) => void;
    /** Where the code goes on itself. */
    onForward?: () => void;
    /** It is on its way there. */
    isBusy?: boolean;
}

export function MoveButtons({ onMove, onForward, isBusy = false }: MoveProps) {
    const m = useMessages().code;
    return (
        <>
            <button type="button" className="button" title={m.keys} onClick={() => onMove(-1)}>
                <Icon name="left" />
                {m.back}
            </button>
            <button
                type="button"
                className="button"
                disabled={isBusy}
                title={onForward ? `${m.forward} (F10)` : m.keys}
                onClick={onForward ?? (() => onMove(1))}
            >
                {m.forward}
                <Icon name="right" />
            </button>
        </>
    );
}
