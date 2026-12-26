/** What can run, and what has run. */
import type { Run } from "../../app/runStore";
import type { WorkspaceState } from "../../app/workspaceStore";
import type { KnownBuild } from "../../core/build";
import { nameOf, type Target } from "../../core/run";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

interface Props {
    workspace: WorkspaceState;
    build: KnownBuild;
    targets: Target[];
    /** The class whose form is open. */
    selected: string | null;
    runs: Run[];
    shown: Run | null;
    onSelect: (target: Target) => void;
    onShow: (run: Run) => void;
}

export function SideList({ workspace, build, targets, selected, runs, shown, onSelect, onShow }: Props) {
    const m = useMessages();
    const { apis } = workspace;
    const group = (title: string, of: Target[]) =>
        of.length > 0 && (
            <div className="stack tight" role="group" aria-label={title}>
                <h2 className="label">{title}</h2>
                {of.map((target) => (
                    <button
                        key={target.api?.name ?? target.className}
                        type="button"
                        className="row"
                        aria-pressed={target.className === selected}
                        onClick={() => onSelect(target)}
                    >
                        <span className="row-text">
                            <span>{nameOf(target)}</span>
                            <span className="technical">{target.api?.name ?? target.className}</span>
                        </span>
                    </button>
                ))}
            </div>
        );
    return (
        <nav className="panel side" aria-label={m.list.title}>
            {build.missing.length > 0 && <p className="notice">{m.list.missing(build.missing.join(", "))}</p>}
            {!targets.length && <p className="notice">{m.list.noClasses}</p>}
            <LoadState of={apis} onRetry={() => void workspace.loadApis()} />
            {apis.status !== "loading" && (
                <>
                    {group(
                        m.list.customApis,
                        targets.filter(({ api }) => api),
                    )}
                    {group(
                        m.list.others,
                        targets.filter(({ api }) => !api),
                    )}
                </>
            )}
            <div className="stack tight" role="group" aria-label={m.list.runs}>
                <h2 className="label">{m.list.runs}</h2>
                {!runs.length && <p className="hint">{m.list.noRuns}</p>}
                {runs.map((run) => {
                    const { crash, steps } = run.recording;
                    const step = crash?.origin.step ?? null;
                    return (
                        <button key={run.id} type="button" className="row" aria-pressed={run === shown} onClick={() => onShow(run)}>
                            <span className={crash ? "mark bad" : "mark good"}>
                                <Icon name={crash ? "close" : "check"} />
                            </span>
                            <span className="row-text">
                                <span>{nameOf(run.target)}</span>
                                <span className="secondary">
                                    {crash ? m.list.crashed(step === null ? null : (steps[step]?.line ?? null)) : m.list.succeeded}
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
