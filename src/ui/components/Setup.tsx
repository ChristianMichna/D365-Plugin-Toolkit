/** What has to be there before anything can run: the helper in the environment, and a build. */
import type { WorkspaceState } from "../../app/workspaceStore";
import type { HelperState } from "../../core/helper";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

function textOf(state: HelperState, environment: string, m: Messages["setup"]["helper"]): string {
    if (state.kind === "missing") return m.missing(environment);
    return state.kind === "ready" ? m.ready : m[state.kind](state.version);
}

function HelperStep({ workspace, environment }: { workspace: WorkspaceState; environment: string }) {
    const { helper: m } = useMessages().setup;
    const { helper, installing } = workspace;
    const kind = helper.status === "ready" ? helper.value.kind : null;
    const isBusy = installing.status === "loading";
    return (
        <section className="panel step" aria-labelledby="helper-step">
            <span className={kind === "ready" ? "number done" : "number"}>{kind === "ready" ? <Icon name="check" /> : 1}</span>
            <div className="stack">
                <h2 id="helper-step">{m.title}</h2>
                <LoadState of={helper} onRetry={() => void workspace.checkHelper()} />
                {helper.status === "ready" && <p>{textOf(helper.value, environment, m)}</p>}
                {kind === "missing" && <p className="hint">{m.removeHint}</p>}
                <LoadState of={installing} busy={kind === "ready" ? m.removing : m.installing} />
                {(kind === "missing" || kind === "older") && !isBusy && (
                    <button type="button" className="button primary" onClick={() => void workspace.install()}>
                        {kind === "missing" ? m.install : m.update}
                    </button>
                )}
                {kind === "ready" && !isBusy && (
                    <button type="button" className="button" onClick={() => void workspace.uninstall()}>
                        {m.remove}
                    </button>
                )}
            </div>
        </section>
    );
}

function ProjectStep({ workspace }: { workspace: WorkspaceState }) {
    const { project: m } = useMessages().setup;
    const { projects, project, build } = workspace;
    const isHelperReady = workspace.helper.status === "ready" && workspace.helper.value.kind === "ready";
    const canChoose = isHelperReady && projects.status !== "loading";
    const found = projects.status === "ready" ? projects.value : null;
    return (
        <section className="panel step" aria-labelledby="project-step">
            <span className={build.status === "ready" ? "number done" : "number"}>{build.status === "ready" ? <Icon name="check" /> : 2}</span>
            <div className="stack">
                <h2 id="project-step">{m.title}</h2>
                {build.status === "ready" ? <p>{project?.name}</p> : <p className="hint">{m.hint}</p>}
                <LoadState of={projects} busy={m.searching} />
                {found?.length === 0 && <p className="notice">{m.none}</p>}
                {found && found.length > 1 && (
                    <div className="stack tight" role="group" aria-label={m.pick}>
                        <p>{m.pick}</p>
                        {found.map((each) => (
                            <button
                                key={`${each.folder}|${each.name}`}
                                type="button"
                                className="row"
                                aria-pressed={each === project}
                                onClick={() => void workspace.selectProject(each)}
                            >
                                <span className="row-text">
                                    <span>{each.name}</span>
                                    <span className="technical">{each.folder}</span>
                                </span>
                            </button>
                        ))}
                    </div>
                )}
                <LoadState of={build} busy={m.reading} onRetry={() => void workspace.selectProject(project)} />
                <button
                    type="button"
                    className={canChoose && !found ? "button primary" : "button"}
                    disabled={!canChoose}
                    onClick={() => void workspace.chooseFolder()}
                >
                    <Icon name="folder" />
                    {found ? m.chooseOther : m.choose}
                </button>
            </div>
        </section>
    );
}

/** @param onBack Null while there is nothing to go back to. */
export function Setup({ workspace, onBack }: { workspace: WorkspaceState; onBack: (() => void) | null }) {
    const m = useMessages();
    const { place } = workspace;
    if (place.status !== "ready")
        return (
            <main className="setup">
                <LoadState of={place} onRetry={() => void workspace.open()} />
            </main>
        );
    const { environment, isAllowed } = place.value;
    if (!environment || !isAllowed)
        return (
            <main className="setup">
                <section className="panel step">
                    <span className="number bad">
                        <Icon name="warning" />
                    </span>
                    <div className="stack">
                        <h1>{m.place.title}</h1>
                        <p>{environment ? m.place.refused(environment.name, environment.stage) : m.place.none}</p>
                        <button type="button" className="button" onClick={() => void workspace.open()}>
                            {m.retry}
                        </button>
                    </div>
                </section>
            </main>
        );
    return (
        <main className="setup">
            <div>
                <h1>{m.setup.title}</h1>
                <p className="hint">{m.setup.intro}</p>
            </div>
            <HelperStep workspace={workspace} environment={environment.name} />
            <ProjectStep workspace={workspace} />
            {onBack && workspace.build.status === "ready" && workspace.helper.status === "ready" && workspace.helper.value.kind === "ready" && (
                <button type="button" className="button primary" onClick={onBack}>
                    {m.setup.done}
                </button>
            )}
        </main>
    );
}
