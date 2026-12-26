import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { createRecordStore } from "../app/recordStore";
import { createRunStore } from "../app/runStore";
import { createWorkspaceStore, type WorkspaceHost } from "../app/workspaceStore";
import { targetsOf, type Target } from "../core/run";
import { Header } from "./components/Header";
import { Icon } from "./components/Icon";
import { RunForm } from "./components/RunForm";
import { RunView } from "./components/RunView";
import { Setup } from "./components/Setup";
import { SideList } from "./components/SideList";
import { draftFor, type Draft } from "./draft";
import { CATALOGS, MessagesContext, type Locale } from "./i18n";

export const LANGUAGE = "language";

function createStores(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    return { workspace, runs: createRunStore(host, () => workspace.getState().refresh()), records: createRecordStore(host.client) };
}

export function App({ host, locale: firstLocale }: { host: WorkspaceHost; locale: Locale }) {
    const [stores] = useState(() => createStores(host));
    const [locale, setLocale] = useState(firstLocale);
    const workspace = useStore(stores.workspace);
    const runs = useStore(stores.runs);
    const records = useStore(stores.records);
    const [selected, setSelected] = useState<string | null>(null);
    const [drafts, setDrafts] = useState<Record<string, Draft>>({});
    const [isSetup, setSetup] = useState(false);
    const m = CATALOGS[locale].messages;

    useEffect(() => {
        const { open, refresh } = stores.workspace.getState();
        void open();
        // The user has built in another window. Whether that worked shows at the next start.
        const lookAgain = () => void (stores.workspace.getState().project && refresh().catch(() => {}));
        window.addEventListener("focus", lookAgain);
        return () => window.removeEventListener("focus", lookAgain);
    }, [stores]);
    useEffect(() => {
        document.documentElement.lang = locale;
    }, [locale]);

    const { place, helper } = workspace;
    const environment = place.status === "ready" ? place.value.environment : null;
    const build = workspace.build.status === "ready" ? workspace.build.value : null;
    const apis = workspace.apis.status === "ready" ? workspace.apis.value : null;
    const targets = useMemo(() => (build ? targetsOf(build, apis ?? []) : []), [build, apis]);
    const isReady = helper.status === "ready" && helper.value.kind === "ready" && build !== null && !isSetup;
    const shown = runs.runs.find(({ id }) => id === runs.shown) ?? null;
    const target = targets.find(({ className }) => className === selected) ?? targets[0] ?? null;
    const draftOf = (each: Target): Draft => drafts[each.className] ?? draftFor(each);

    const select = (each: Target) => {
        setSelected(each.className);
        runs.show(null);
    };
    return (
        <MessagesContext value={m}>
            <div className="app">
                <Header
                    environment={environment}
                    build={isReady ? build : null}
                    locale={locale}
                    onLocale={(chosen) => {
                        setLocale(chosen);
                        void host.localStore.set(LANGUAGE, chosen).catch(() => {});
                    }}
                    onChangeProject={() => setSetup(true)}
                >
                    {/* A run that changes data is only started from its form, where the user confirms it. */}
                    {isReady && shown && !shown.keep && (
                        <button type="button" className="button primary large" disabled={runs.current !== null} onClick={() => void runs.start(shown)}>
                            <Icon name="play" />
                            {runs.current ? m.form.running : m.result.again}
                        </button>
                    )}
                </Header>
                {isReady ? (
                    <div className="workspace">
                        <SideList
                            workspace={workspace}
                            build={build}
                            targets={targets}
                            selected={shown ? null : (target?.className ?? null)}
                            runs={runs.runs}
                            shown={shown}
                            onSelect={select}
                            onShow={(run) => runs.show(run.id)}
                        />
                        {shown ? (
                            <RunView key={shown.id} run={shown} failure={runs.failure} onChange={() => select(shown.target)} />
                        ) : (
                            target &&
                            workspace.apis.status !== "loading" && (
                                <main className="run">
                                    <RunForm
                                        key={target.className}
                                        target={target}
                                        environment={environment?.name ?? ""}
                                        draft={draftOf(target)}
                                        onDraft={(draft) => setDrafts({ ...drafts, [target.className]: draft })}
                                        records={records}
                                        runs={runs}
                                    />
                                </main>
                            )
                        )}
                    </div>
                ) : (
                    <Setup workspace={workspace} onBack={isSetup ? () => setSetup(false) : null} />
                )}
            </div>
        </MessagesContext>
    );
}
