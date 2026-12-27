/** What can run, and what has run. */
import type { Run } from "../../app/runStore";
import type { DebugState } from "../../app/debugStore";
import type { WorkspaceState } from "../../app/workspaceStore";
import type { KnownBuild } from "../../core/build";
import { idOf, nameOf, type Target } from "../../core/run";
import type { PluginStep } from "../../core/steps";
import type { ReactNode } from "react";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

interface Props {
    workspace: WorkspaceState;
    build: KnownBuild;
    targets: Target[];
    /** The one whose form is open. */
    selected: Target | null;
    runs: Run[];
    /** The one in view, or the two that are compared. */
    shown: Run[];
    onSelect: (target: Target) => void;
    onShow: (run: Run) => void;
    debug: DebugState;
    /** Whether the run that waits is in view. */
    isDebugShown: boolean;
    onShowDebug: () => void;
    /** The test cases. */
    children: ReactNode;
}

export function SideList({ workspace, build, targets, selected, runs, shown, onSelect, onShow, debug, isDebugShown, onShowDebug, children }: Props) {
    const m = useMessages();
    const { callers } = workspace;
    const next = debug.place?.recording.steps[debug.place.open[0]?.step ?? -1];
    /** What tells a step from others that stand for the same change: the first of these that none of them shares. */
    const differenceOf = (step: PluginStep): string | null => {
        const steps = targets.flatMap((target) => target.step ?? []);
        const twins = steps.filter((each) => nameOf(each) === nameOf(step) && (["message", "table", "stage"] as const).every((key) => each[key] === step[key]));
        if (twins.length < 2) return null;
        const facts = (of: PluginStep) => [of.filter.join(", ") || m.step.everyChange, of.className, of.name, of.id];
        return facts(step).find((fact, index) => twins.filter((each) => facts(each)[index] === fact).length === 1) ?? null;
    };
    const group = (title: string, of: Target[]) =>
        of.length > 0 && (
            <div className="stack tight" role="group" aria-label={title}>
                <h2 className="label">{title}</h2>
                {of.map((target) => (
                    <button key={idOf(target)} type="button" className="row" aria-pressed={target === selected} onClick={() => onSelect(target)}>
                        <span className="row-text">
                            <span>{nameOf(target)}</span>
                            {target.step ? (
                                <span className="secondary">
                                    {m.step.on(target.step.message, target.step.table)}, {target.step.stage}
                                </span>
                            ) : (
                                <span className="technical">{idOf(target)}</span>
                            )}
                            {target.step && <span className="secondary whole">{differenceOf(target.step)}</span>}
                        </span>
                    </button>
                ))}
            </div>
        );
    return (
        <nav className="panel side" aria-label={m.list.title}>
            {build.missing.length > 0 && <p className="notice">{m.list.missing(build.missing.join(", "))}</p>}
            {!targets.length && <p className="notice">{m.list.noClasses}</p>}
            <LoadState of={callers} onRetry={() => void workspace.findCallers()} />
            {(callers.status === "ready" || callers.status === "failed") && (
                <>
                    {group(
                        m.list.customApis,
                        targets.filter(({ api }) => api),
                    )}
                    {group(
                        m.list.steps,
                        targets.filter(({ step }) => step),
                    )}
                    {group(
                        m.list.others,
                        targets.filter(({ api, step }) => !api && !step),
                    )}
                </>
            )}
            {children}
            <div className="stack tight" role="group" aria-label={m.list.runs}>
                <h2 className="label">{m.list.runs}</h2>
                {debug.order && (
                    <button type="button" className="row" aria-pressed={isDebugShown} onClick={onShowDebug}>
                        <span className="mark warn">
                            <Icon name={debug.phase === "stopped" ? "pause" : "play"} />
                        </span>
                        <span className="row-text">
                            <span>
                                {nameOf(debug.order.target)}
                                {debug.order.target.step && `, ${debug.order.target.step.message}`}
                            </span>
                            <span className="secondary">{debug.phase === "stopped" && next ? m.debug.inList(next.line) : m.debug.running}</span>
                        </span>
                        <span className="secondary">{m.time(debug.at)}</span>
                    </button>
                )}
                {!runs.length && !debug.order && <p className="hint">{m.list.noRuns}</p>}
                {runs.map((run) => {
                    const { crash, steps } = run.recording;
                    const step = crash?.origin.step ?? null;
                    return (
                        <button key={run.id} type="button" className="row" aria-pressed={shown.includes(run)} onClick={() => onShow(run)}>
                            <span className={crash ? "mark bad" : "mark good"}>
                                <Icon name={crash ? "close" : "check"} />
                            </span>
                            <span className="row-text">
                                <span>
                                    {nameOf(run.target)}
                                    {run.target.step && `, ${run.target.step.message}`}
                                </span>
                                <span className="secondary">
                                    {crash ? m.list.crashed(step === null ? null : (steps[step]?.line ?? null)) : m.list.succeeded(run.keep)}
                                </span>
                            </span>
                            <span className="secondary">{m.time(run.at)}</span>
                        </button>
                    );
                })}
            </div>
        </nav>
    );
}
