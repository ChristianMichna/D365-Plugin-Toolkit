/** The code of a run, one step at a time. */
import { memo, useEffect, useMemo, useRef } from "react";
import type { DebugState } from "../../app/debugStore";
import type { Run } from "../../app/runStore";
import { valuesByLine, type Recording, type Variable } from "../../core/recording";
import { fileName, firstLine } from "../file";
import { tokensOf } from "../highlight";
import { useMessages } from "../i18n";
import { Icon, type IconName } from "./Icon";

export const Line = memo(function Line({ text }: { text: string }) {
    return tokensOf(text).map(({ text: part, kind }, index) =>
        kind ? (
            <span key={index} className={`code-${kind}`}>
                {part}
            </span>
        ) : (
            part
        ),
    );
});

/** Longer ones stand beside the code in full. */
const MOST_CHARACTERS = 60;

const inline = (values: Variable[]) =>
    values
        .map(({ name, text }) => `${name} = ${firstLine(text)}`)
        .map((text) => (text.length > MOST_CHARACTERS ? `${text.slice(0, MOST_CHARACTERS)}…` : text))
        .join(", ");

interface Mark {
    step: number;
    icon: IconName;
    text: string;
    isBad: boolean;
}

/** The rest is in the timeline. */
const MOST_MARKS = 30;

function Marks({ recording, step, onStep }: { recording: Recording; step: number; onStep: (step: number) => void }) {
    const m = useMessages().code;
    const { steps, calls, traces, exceptions, crash } = recording;
    const mark = (step: number | null, icon: IconName, text: string, isBad: boolean): Mark[] => (step === null ? [] : [{ step, icon, text, isBad }]);
    const marks = [
        ...calls.flatMap(({ step, message, table, error }) => mark(step, "right", [message, table].filter(Boolean).join(" "), error !== null)),
        ...traces.flatMap(({ step }) => mark(step, "chat", m.trace, false)),
        ...exceptions.flatMap((each) => mark(each.step, "warning", each === crash?.origin ? m.crash : m.exception, each === crash?.origin)),
    ].sort((a, b) => a.step - b.step);
    if (!marks.length) return null;
    // The crash is what most people look for, so it always has a place.
    const shown = marks.filter(({ isBad, icon }, index) => index < MOST_MARKS || (isBad && icon === "warning"));
    return (
        <div className="marks" role="group" aria-label={m.marks}>
            {shown.map((mark, index) => (
                <button
                    key={index}
                    type="button"
                    className={mark.isBad ? "mark-button bad" : "mark-button"}
                    aria-pressed={mark.step === step}
                    onClick={() => onStep(mark.step)}
                >
                    <Icon name={mark.icon} size={13} />
                    {steps[mark.step]?.line} {mark.text}
                </button>
            ))}
            {marks.length > shown.length && <span className="hint">{m.more(marks.length - shown.length)}</span>}
        </div>
    );
}

interface Props {
    run: Pick<Run, "recording" | "sources">;
    step: number;
    onStep: (step: number) => void;
    debug: Pick<DebugState, "breakpoints" | "toggle">;
    /** The one that is next while the code waits. Null for a run that is over. */
    next: number | null;
}

export function CodeView({ run, step, onStep, debug, next }: Props) {
    const m = useMessages().code;
    const { recording, sources } = run;
    const { steps, crash } = recording;
    const now = steps[step];
    const values = useMemo(() => valuesByLine(recording, step), [recording, step]);
    const current = useRef<HTMLLIElement>(null);
    useEffect(() => {
        current.current?.scrollIntoView({ block: "nearest" });
    }, [run, step]);
    if (!now) return null;
    const source = sources[now.file];
    const isCrash = crash?.origin.step === step;
    /** The next time the line runs, or the first time. */
    const stepAt = (line: number) => {
        const isHere = (each: (typeof steps)[number]) => each.file === now.file && each.line === line;
        const later = steps.findIndex((each, index) => index > step && isHere(each));
        return later < 0 ? steps.findIndex(isHere) : later;
    };
    const stoppable = recording.stoppable.get(now.file);
    const colour = isCrash ? "now bad" : step === next ? "now next" : "now";
    const position = step === next ? m.stepNow(step + 1) : m.step(step + 1, steps.length);
    const visited = new Set(steps.filter(({ file }) => file === now.file).map(({ line }) => line));
    return (
        <>
            <div className="code-title">
                <strong>{fileName(now.file)}</strong>
                <span className="technical">{now.method}</span>
            </div>
            {source?.isNewer && <p className="notice">{m.isNewer}</p>}
            {source ? (
                <ol className="code">
                    {source.lines.map((text, index) => {
                        const line = index + 1;
                        const isNow = line === now.line;
                        const set = values.get(line);
                        const hasBreakpoint = debug.breakpoints.some((each) => each.file === now.file && each.line === line);
                        return (
                            <li key={line} ref={isNow ? current : null} className={isNow ? colour : undefined} aria-current={isNow ? "step" : undefined}>
                                {stoppable?.has(line) || hasBreakpoint ? (
                                    <button
                                        type="button"
                                        className="breakpoint"
                                        aria-label={m.breakpoint(line)}
                                        title={m.breakpoint(line)}
                                        aria-pressed={hasBreakpoint}
                                        onClick={() => debug.toggle({ file: now.file, line })}
                                    />
                                ) : (
                                    <span className="breakpoint" />
                                )}
                                {visited.has(line) ? (
                                    <button type="button" className="line-number" aria-label={m.goTo(line)} onClick={() => onStep(stepAt(line))}>
                                        {line}
                                    </button>
                                ) : (
                                    <span className="line-number off">{line}</span>
                                )}
                                <span className="line-text">
                                    <code>
                                        <Line text={text} />
                                    </code>
                                    {set && <span className="inline-value">{inline(set)}</span>}
                                </span>
                            </li>
                        );
                    })}
                </ol>
            ) : (
                <p className="notice">{m.noSource(now.file)}</p>
            )}
            <div className="steps">
                <div className="line">
                    <button type="button" className="button square" aria-label={m.back} disabled={step === 0} onClick={() => onStep(step - 1)}>
                        <Icon name="left" />
                    </button>
                    <button
                        type="button"
                        className="button square"
                        aria-label={m.forward}
                        disabled={step === steps.length - 1}
                        onClick={() => onStep(step + 1)}
                    >
                        <Icon name="right" />
                    </button>
                    <span className="position">{position}</span>
                    <input
                        type="range"
                        aria-label={m.slider}
                        aria-valuetext={position}
                        min={0}
                        max={steps.length - 1}
                        value={step}
                        onChange={({ target }) => onStep(Number(target.value))}
                    />
                </div>
                <Marks recording={recording} step={step} onStep={onStep} />
            </div>
        </>
    );
}
