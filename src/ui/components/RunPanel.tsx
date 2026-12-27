/** The right side: how the last run has ended or where it waits, the code with what each line has done, and what came of it. */
import { useEffect, useState, type ReactNode } from "react";
import type { DebugState, Place } from "../../app/debugStore";
import type { Failure } from "../../app/loadable";
import type { Run } from "../../app/runStore";
import type { Resume } from "../../core/debug";
import type { Recording } from "../../core/recording";
import { nameOf, type Source, type Target } from "../../core/run";
import { fileName } from "../file";
import { useMessages, type Messages } from "../i18n";
import { CodeView } from "./CodeView";
import { Details, type Tab } from "./Details";
import { Icon, type IconName } from "./Icon";
import { FailureNote } from "./LoadState";
import type { OpenRecordPage } from "./OpenRecord";

export interface ClassCode {
    file: string;
    source: Source;
}

type Sources = Record<string, Source>;

/** The first line that does something, and neither the constructor nor the base class that most projects have in front of their own code. */
function firstStep(recording: Recording, sources: Sources, target: Target): number {
    const isFirst = ({ method, file, line }: Recording["steps"][number]) =>
        method.startsWith(`${nameOf(target)}.`) && !method.endsWith(".ctor") && !isBracket(sources[file]?.lines[line - 1]);
    return Math.max(recording.steps.findIndex(isFirst), 0);
}

const isBracket = (line: string | undefined) => /^\s*[{}]\s*$/.test(line ?? "");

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
function Recorded({ className, recording, sources, run, open, step, onStep, debug, onOpenRecord, children }: CodeProps) {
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

const Outcome = ({ tone, title, children, actions }: OutcomeProps) => (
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

function MoveButtons({ onMove, onForward, isBusy = false }: MoveProps) {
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
    /** The next one is on its way. */
    isRunning: boolean;
    debug: DebugState;
    onOpenRecord: OpenRecordPage;
    actions: ReactNode;
    children: ReactNode;
}

function Finished({ run, isStale, isBeforeEnded, isNewBuild, before, onCompare, isRunning, debug, onOpenRecord, actions, children }: FinishedProps) {
    const m = useMessages();
    const { recording, sources, target, keep, stops, call, build } = run;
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
                        tone={isRunning ? "busy" : isStale || isBeforeEnded ? "warn" : crash ? "bad" : "good"}
                        title={isRunning ? m.form.running : title}
                        actions={
                            <>
                                {actions}
                                {steps.length > 0 && <MoveButtons onMove={onMove} />}
                            </>
                        }
                    >
                        {(isStale || isBeforeEnded) && !isRunning && <p className="stale">{isBeforeEnded ? m.debug.isBeforeEnded : m.result.isStale}</p>}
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

/** A run on the computer of the user while it is on its way: where it waits, and how it goes on. */
function Debugged({ className, debug, onOpenRecord, children }: { className: string; debug: DebugState; onOpenRecord: OpenRecordPage; children: ReactNode }) {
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
                        <p className="hint">{isWaiting ? whyHere(place, m) : m.runningHint}</p>
                    </Outcome>
                    {open.length > 1 && <OpenCalls recording={recording} open={open} step={step} onStep={setStep} />}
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
    /** The user has ended a run after the one in view. */
    isBeforeEnded: boolean;
    /** Something is on its way to the environment. */
    isRunning: boolean;
    /** Whether the run on the computer of the user is in view. */
    isDebugged: boolean;
    debug: DebugState;
    onOpenRecord: OpenRecordPage;
    /** The code of the class, to look at before the first run. Null while nobody knows it. */
    code: ClassCode | null;
    /** Why the last run has no recording. */
    failure: (Failure & { mayHaveWritten: boolean }) | null;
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
    isBeforeEnded,
    isRunning,
    isDebugged,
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
            {failure?.mayHaveWritten && !isRunning && <p className="problem">{m.form.mayHaveWritten}</p>}
            {isDebugged ? (
                <Debugged className={className} debug={debug} onOpenRecord={onOpenRecord}>
                    {plain}
                </Debugged>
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
