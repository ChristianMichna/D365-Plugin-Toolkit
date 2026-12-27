import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { bindToEnvironment } from "../app/boundHost";
import { createCaseStore } from "../app/caseStore";
import { createRunStore, earlierRuns, isSameInput, keyOf as orderKey, type Run } from "../app/runStore";
import { createWorkspaceStore, type WorkspaceHost } from "../app/workspaceStore";
import { outcomeOf } from "../core/cases";
import { isForEveryTable } from "../core/change";
import { idOf, prepare, targetsOf, type Target } from "../core/run";
import { knownCases, type KnownCase } from "./cases";
import { CaseBox } from "./components/CaseBox";
import { CaseList } from "./components/CaseList";
import { CompareView } from "./components/CompareView";
import { Header } from "./components/Header";
import { Icon } from "./components/Icon";
import { RunForm } from "./components/RunForm";
import { RunView } from "./components/RunView";
import { Setup } from "./components/Setup";
import { SideList } from "./components/SideList";
import { StepPanel } from "./components/StepPanel";
import { draftFor, keyOf, type Draft } from "./draft";
import { CATALOGS, MessagesContext, useMessages, type Locale } from "./i18n";

export const LANGUAGE = "language";

function createStores(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    return {
        workspace,
        runs: createRunStore(host, workspace.getState()),
        cases: createCaseStore(host.localStore, workspace),
        client: host.client,
        onConnectionChange: host.onConnectionChange,
    };
}

export function App({ host, locale: firstLocale }: { host: WorkspaceHost; locale: Locale }) {
    const [locale, setLocale] = useState(firstLocale);
    /** How often the window has got another connection. */
    const [moves, setMoves] = useState(0);
    useEffect(() => {
        document.documentElement.lang = locale;
    }, [locale]);
    return (
        <MessagesContext value={CATALOGS[locale].messages}>
            {/* Nothing of one environment is left when another one takes its place. */}
            <Workbench
                key={moves}
                host={host}
                locale={locale}
                onLocale={(chosen) => {
                    setLocale(chosen);
                    void host.localStore.set(LANGUAGE, chosen).catch(() => {});
                }}
                onMoved={() => setMoves((before) => before + 1)}
            />
        </MessagesContext>
    );
}

interface Props {
    host: WorkspaceHost;
    locale: Locale;
    onLocale: (locale: Locale) => void;
    onMoved: () => void;
}

function Workbench({ host, locale, onLocale, onMoved }: Props) {
    const [stores] = useState(() => createStores(bindToEnvironment(host)));
    const workspace = useStore(stores.workspace);
    const runs = useStore(stores.runs);
    const cases = useStore(stores.cases);
    const [selected, setSelected] = useState<Target | null>(null);
    const [drafts, setDrafts] = useState<Record<string, Draft>>({});
    /** How often a test case was opened, which fills the form anew. */
    const [opened, setOpened] = useState(0);
    const [isSetup, setSetup] = useState(false);
    const m = useMessages();

    useEffect(() => {
        const { open, refresh, findCallers } = stores.workspace.getState();
        void open();
        // The user has built or registered something in another window. Whether that worked shows at the next start.
        const lookAgain = () => {
            if (!stores.workspace.getState().project) return;
            void refresh().catch(() => {});
            void findCallers(true);
        };
        window.addEventListener("focus", lookAgain);
        return () => window.removeEventListener("focus", lookAgain);
    }, [stores]);
    useEffect(() => stores.onConnectionChange(onMoved), [stores, onMoved]);

    const { place, helper } = workspace;
    const environment = place.status === "ready" ? place.value.environment : null;
    const build = workspace.build.status === "ready" ? workspace.build.value : null;
    const callers = workspace.callers.status === "ready" ? workspace.callers.value : undefined;
    const targets = useMemo(() => (build ? targetsOf(build, callers) : []), [build, callers]);
    const assembly = build?.assembly;
    useEffect(() => void stores.cases.getState().load(), [stores, environment, assembly]);
    const areCallersKnown = workspace.callers.status === "ready" || workspace.callers.status === "failed";
    const isReady = helper.status === "ready" && helper.value.kind === "ready" && build !== null && !isSetup;
    const ofProject = runs.runs.filter((run) => run.build.assembly === build?.assembly);
    const shown = ofProject.find(({ id }) => id === runs.shown) ?? null;
    const earlier = shown ? earlierRuns(ofProject, shown) : [];
    const compared = earlier.find(({ id }) => id === runs.comparedWith) ?? null;
    // A class that nothing called may have got a Custom API or a step since.
    const target =
        targets.find((each) => selected && idOf(each) === idOf(selected)) ??
        targets.find(({ className }) => className === selected?.className) ??
        targets[0] ??
        null;

    const draft = target && draftFor(target, drafts[keyOf(target)] ?? (target.step ? undefined : drafts[keyOf({ ...target, api: null })]));

    /** With the step or the Custom API as it is now. */
    const again = (run: Run) => void runs.start({ ...run, target: targets.find((each) => keyOf(each) === keyOf(run.target)) ?? run.target });
    const known = cases.cases.status === "ready" && build ? knownCases(cases.cases.value, targets, runs.attempts, build.builtAt) : [];
    /** What the form or the run in view would send. */
    const order = shown ?? (target && draft && { target, ...draft });
    const key = order && orderKey(order);
    const knownCase = known.find((each) => each.key === key) ?? null;
    const attempt = runs.attempts[key ?? ""];
    const outcome = shown ? outcomeOf(shown.recording) : attempt?.builtAt === build?.builtAt ? (attempt?.outcome ?? null) : null;
    const canBeSaved =
        order !== null &&
        !(order.target.step && isForEveryTable(order.target.step)) &&
        !Object.keys(prepare(order.target, order.inputs, order.record?.id ?? null).problems).length;
    const lastRun = shown ? null : ofProject.find(({ id }) => id === attempt?.run);
    const caseBox = order && canBeSaved && cases.cases.status === "ready" && (
        <CaseBox
            key={key}
            store={cases}
            order={{ target: idOf(order.target), className: order.target.className, inputs: order.inputs, record: order.record }}
            outcome={outcome}
            known={knownCase}
            names={known.map(({ testCase }) => testCase.name)}
            onShowRun={outcome && lastRun ? () => runs.show(lastRun.id) : null}
        />
    );
    const openCase = ({ testCase, order }: KnownCase) => {
        if (!order) return;
        setDrafts({ ...drafts, [keyOf(order.target)]: { inputs: order.typed, record: testCase.record, keep: false } });
        setOpened(opened + 1);
        select(order.target);
    };
    const runAll = () => {
        const orders = known.flatMap(({ order, testCase }) =>
            order && !Object.keys(order.problems).length ? [{ target: order.target, inputs: order.typed, record: testCase.record }] : [],
        );
        void runs.startAll(orders);
    };
    const select = (each: Target) => {
        setSelected(each);
        runs.show(null);
    };
    return (
        <div className="app">
            <Header environment={environment} build={isReady ? build : null} locale={locale} onLocale={onLocale} onChangeProject={() => setSetup(true)}>
                {/* A run that changes data is only started from its form, where the user confirms it. */}
                {isReady && shown && !shown.keep && (
                    <button type="button" className="button primary large" disabled={runs.current !== null} onClick={() => again(shown)}>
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
                        selected={shown ? null : target}
                        runs={ofProject}
                        shown={[shown, compared].flatMap((run) => run ?? [])}
                        onSelect={select}
                        onShow={(run) => runs.show(run.id)}
                    >
                        {areCallersKnown && (
                            <CaseList store={cases} cases={known} selected={knownCase} isRunning={runs.current !== null} onOpen={openCase} onRunAll={runAll} />
                        )}
                    </SideList>
                    {shown && compared ? (
                        <CompareView
                            before={compared}
                            after={shown}
                            earlier={earlier}
                            failure={runs.failure}
                            onBefore={(run) => runs.show(shown.id, run.id)}
                            onBack={() => runs.show(shown.id)}
                        />
                    ) : shown ? (
                        <RunView
                            key={shown.id}
                            run={shown}
                            failure={runs.failure}
                            earlier={earlier.find((run) => isSameInput(run, shown)) ?? earlier[0] ?? null}
                            onCompare={(run) => runs.show(shown.id, run.id)}
                            caseBox={caseBox}
                            onChange={() => {
                                setDrafts({ ...drafts, [keyOf(shown.target)]: { inputs: shown.inputs, record: shown.record, keep: shown.keep } });
                                select(shown.target);
                            }}
                        />
                    ) : (
                        target &&
                        draft &&
                        areCallersKnown && (
                            <>
                                <main className="run">
                                    <RunForm
                                        key={`${keyOf(target)} ${opened}`}
                                        target={target}
                                        environment={environment?.name ?? ""}
                                        draft={draft}
                                        onDraft={(changed) => setDrafts({ ...drafts, [keyOf(target)]: changed })}
                                        client={stores.client}
                                        runs={runs}
                                    />
                                    {caseBox}
                                </main>
                                {target.step && !isForEveryTable(target.step) && <StepPanel step={target.step} draft={draft} />}
                            </>
                        )
                    )}
                </div>
            ) : (
                <Setup workspace={workspace} onBack={isSetup ? () => setSetup(false) : null} />
            )}
        </div>
    );
}
