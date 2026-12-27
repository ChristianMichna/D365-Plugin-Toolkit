/** The right side: how the last run has ended or where it waits, the code with what each line has done, and what came of it. */
import { useState, type ReactNode } from "react";
import type { DebugState } from "../../app/debugStore";
import type { FailedStart, Run } from "../../app/runStore";
import type { Recording } from "../../core/recording";
import { nameOf, type Source, type Target } from "../../core/run";
import { fileName } from "../file";
import { useMessages } from "../i18n";
import { CodeView } from "./CodeView";
import { DebugPanel } from "./DebugPanel";
import { FailureNote } from "./LoadState";
import type { OpenRecordPage } from "./OpenRecord";
import { isBracket, MoveButtons, Outcome, Recorded, type Sources } from "./Recorded";

export interface ClassCode {
    file: string;
    source: Source;
}

/** The first line that does something, and neither the constructor nor the base class that most projects have in front of their own code. */
function firstStep(recording: Recording, sources: Sources, target: Target): number {
    const isFirst = ({ method, file, line }: Recording["steps"][number]) =>
        method.startsWith(`${nameOf(target)}.`) && !method.endsWith(".ctor") && !isBracket(sources[file]?.lines[line - 1]);
    return Math.max(recording.steps.findIndex(isFirst), 0);
}

interface FinishedProps {
    run: Run;
    /** The inputs are others by now. */
    isStale: boolean;
    /** The user has ended a later one, so this is not what came of it. */
    isBeforeEnded: boolean;
    /** The run before had another build. */
    isNewBuild: boolean;
    /** With the same inputs and the build before. */
    before: Run | null;
    onCompare: (before: Run) => void;
    hasOldValues: boolean;
    onShowChanged: (() => void) | null;
    /** The next one is on its way. */
    isRunning: boolean;
    debug: DebugState;
    onOpenRecord: OpenRecordPage;
    actions: ReactNode;
    children: ReactNode;
}

function Finished({
    run,
    isStale,
    isBeforeEnded,
    isNewBuild,
    before,
    onCompare,
    hasOldValues,
    onShowChanged,
    isRunning,
    debug,
    onOpenRecord,
    actions,
    children,
}: FinishedProps) {
    const m = useMessages();
    const { recording, sources, target, keep, stops, isBlind, call, build } = run;
    const { crash, steps, durationMs } = recording;
    const [step, setStep] = useState(() => (steps.length ? (crash?.origin.step ?? firstStep(recording, sources, target)) : null));
    const at = crash && crash.origin.step !== null ? steps[crash.origin.step] : undefined;
    const title = !crash ? m.result.success : at ? m.result.crashAt(at.line, fileName(at.file)) : m.result.crash;
    const isKept = keep && !crash;
    const facts = [m.ms(durationMs), ...(isKept ? [] : [m.result.rolledBack])];
    return (
        <Recorded
            className={target.className}
            recording={recording}
            sources={sources}
            run={run}
            open={[]}
            step={step}
            onStep={setStep}
            debug={debug}
            onOpenRecord={onOpenRecord}
        >
            {(onMove) => (
                <>
                    <Outcome
                        tone={isRunning ? "busy" : isStale || isBeforeEnded || hasOldValues ? "warn" : crash ? "bad" : "good"}
                        title={isRunning ? m.form.running : title}
                        actions={
                            <>
                                {actions}
                                {steps.length > 0 && <MoveButtons onMove={onMove} />}
                            </>
                        }
                    >
                        {(isStale || isBeforeEnded) && !isRunning && <p className="stale">{isBeforeEnded ? m.debug.isBeforeEnded : m.result.isStale}</p>}
                        {hasOldValues && !isRunning && <p className="stale">{m.result.hasOldValues}</p>}
                        {onShowChanged && !isRunning && (
                            <button type="button" className="link" onClick={onShowChanged}>
                                {m.result.showChanged}
                            </button>
                        )}
                        {isBlind && !isRunning && <p className="stale">{m.debug.isBlind}</p>}
                        {isKept && <p className="stale">{m.result.isKept}</p>}
                        {crash && (
                            <p>
                                {crash.origin.message} <span className="technical">{crash.origin.type}</span>
                            </p>
                        )}
                        {crash && crash.origin.message !== crash.message && (
                            <p className="hint">
                                {m.result.reported} {crash.message}
                            </p>
                        )}
                        <p className="hint">
                            {facts.join(", ")}
                            {call && `. ${m.capture.with(m.exactTime(call.at))}`}
                            {isNewBuild && `. ${m.result.newBuild(m.time(build.builtAt))}`}
                            {stops !== null && `. ${m.debug.wasLocal(stops)}`}
                        </p>
                        {before && (
                            <button type="button" className="link" onClick={() => onCompare(before)}>
                                {m.result.compare(m.time(before.build.builtAt))}
                            </button>
                        )}
                    </Outcome>
                    {children}
                </>
            )}
        </Recorded>
    );
}

interface Props {
    /** Of the class in view. */
    className: string;
    /** The one in view. */
    run: Run | null;
    isStale: boolean;
    /** The run before had another build. */
    isNewBuild: boolean;
    /** With the same inputs and the build before. */
    before: Run | null;
    onCompare: (before: Run) => void;
    /** Another plug-in had changed the values of the real call after the tool has heard them. */
    hasOldValues: boolean;
    /** Null when it has not run with the changed values. */
    onShowChanged: (() => void) | null;
    /** The user has ended a run after the one in view. */
    isBeforeEnded: boolean;
    /** Something is on its way to the environment. */
    isRunning: boolean;
    /** Whether the run on the computer of the user is in view. */
    isDebugged: boolean;
    /** That one has other inputs than those that are entered. */
    isOtherDebugged: boolean;
    debug: DebugState;
    onOpenRecord: OpenRecordPage;
    /** The code of the class, to look at before the first run. Null while nobody knows it. */
    code: ClassCode | null;
    /** Why the last run has no recording. */
    failure: FailedStart | null;
    environment: string;
    /** How many breakpoints the next run would stop at. */
    stops: number;
    /** Opens the earlier runs. */
    actions: ReactNode;
    /** The earlier runs. */
    children: ReactNode;
}

export function RunPanel({
    className,
    run,
    isStale,
    isNewBuild,
    before,
    onCompare,
    hasOldValues,
    onShowChanged,
    isBeforeEnded,
    isRunning,
    isDebugged,
    isOtherDebugged,
    debug,
    onOpenRecord,
    code,
    failure,
    environment,
    stops,
    actions,
    children,
}: Props) {
    const m = useMessages();
    const plain = code && (
        <>
            {code.source.isNewer && <p className="notice">{m.code.isNewer}</p>}
            <CodeView
                className={className}
                file={code.file}
                source={code.source}
                recording={null}
                step={null}
                open={[]}
                onStep={() => {}}
                onMove={() => {}}
                debug={debug}
            />
        </>
    );
    return (
        <main className="panel run">
            {failure && !isRunning && <FailureNote of={failure} title={m.form.failed} />}
            {failure && run && !isRunning && <p className="notice">{m.result.isBefore}</p>}
            {failure?.mayHaveWritten && !isRunning && <p className="problem">{m.form.mayHaveWritten}</p>}
            {isDebugged ? (
                <DebugPanel className={className} debug={debug} isStale={isOtherDebugged} onOpenRecord={onOpenRecord}>
                    {plain}
                </DebugPanel>
            ) : (
                <>
                    {run ? (
                        <Finished
                            key={run.id}
                            run={run}
                            isStale={isStale}
                            isNewBuild={isNewBuild}
                            before={before}
                            onCompare={onCompare}
                            hasOldValues={hasOldValues}
                            onShowChanged={onShowChanged}
                            isBeforeEnded={isBeforeEnded}
                            isRunning={isRunning}
                            debug={debug}
                            onOpenRecord={onOpenRecord}
                            actions={actions}
                        >
                            {children}
                        </Finished>
                    ) : (
                        <>
                            <Outcome
                                tone={isRunning ? "busy" : "idle"}
                                title={isRunning ? m.form.running : isBeforeEnded ? m.debug.ended : m.result.none}
                                actions={actions}
                            >
                                {code && <p className="hint">{m.result.noneHint}</p>}
                            </Outcome>
                            {children}
                            {plain}
                        </>
                    )}
                    {/* At the end, so that the line the user has just clicked stays where it is. */}
                    {stops > 0 && !run?.stops && <p className="hint about">{m.debug.about(environment)}</p>}
                </>
            )}
        </main>
    );
}
