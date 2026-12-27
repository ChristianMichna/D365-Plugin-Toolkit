import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { bindToEnvironment } from "../app/boundHost";
import { createCaptureStore, type CaptureState } from "../app/captureStore";
import { createCaseStore } from "../app/caseStore";
import { createDebugStore } from "../app/debugStore";
import { createRunStore, earlierRuns, isSameInput, keyOf as orderKey, type Order, type Run } from "../app/runStore";
import { createWorkspaceStore, type WorkspaceHost } from "../app/workspaceStore";
import { caseTarget } from "../core/cases";
import { isForEveryTable } from "../core/change";
import { outcomeOf } from "../core/outcome";
import type { Environment } from "../core/ports";
import { idOf, prepare, targetsOf, type Target } from "../core/run";
import { caseInView, isCurrent, knownCases, type KnownCase } from "./cases";
import { AiGuide } from "./components/AiGuide";
import { CaseBox } from "./components/CaseBox";
import { CaseList } from "./components/CaseList";
import { DebugButton } from "./components/Breakpoints";
import { CompareView } from "./components/CompareView";
import { DebugView } from "./components/DebugView";
import { Header } from "./components/Header";
import { Icon } from "./components/Icon";
import { FailureNote } from "./components/LoadState";
import { RunForm } from "./components/RunForm";
import { RunView } from "./components/RunView";
import { Setup } from "./components/Setup";
import { SideList } from "./components/SideList";
import { StepPanel } from "./components/StepPanel";
import { draftFor, keyOf, NEW_DRAFT, type Draft } from "./draft";
import { CATALOGS, MessagesContext, useMessages, type Locale } from "./i18n";

export const LANGUAGE = "language";

function createStores(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    const runs = createRunStore(host, workspace.getState());
    return {
        workspace,
        runs,
        debug: createDebugStore(host, workspace.getState(), runs),
        cases: createCaseStore(host.localStore, workspace),
        capture: createCaptureStore(host, workspace),
        client: host.client,
        onConnectionChange: host.onConnectionChange,
    };
}

export function App({ host, locale: firstLocale }: { host: WorkspaceHost; locale: Locale }) {
    const [locale, setLocale] = useState(firstLocale);
    /** How often the window has got another connection. */
    const [moves, setMoves] = useState(0);
    /** The environment whose settings nobody could put back, because the window has another one now. */
    const [leftOn, setLeftOn] = useState<Environment | null>(null);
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
                leftOn={leftOn}
                onMoved={(from, { phase, leftOn, isClean }) => {
                    setMoves((before) => before + 1);
                    if (phase !== "off" || leftOn) setLeftOn(from);
                    else if (isClean) setLeftOn((before) => (before?.address === from?.address ? null : before));
                }}
            />
        </MessagesContext>
    );
}

interface Props {
    host: WorkspaceHost;
    locale: Locale;
    onLocale: (locale: Locale) => void;
    leftOn: Environment | null;
    onMoved: (from: Environment | null, capture: CaptureState) => void;
}

function Workbench({ host, locale, onLocale, leftOn, onMoved }: Props) {
    const [stores] = useState(() => createStores(bindToEnvironment(host)));
    const workspace = useStore(stores.workspace);
    const runs = useStore(stores.runs);
    const cases = useStore(stores.cases);
    const capture = useStore(stores.capture);
    const debug = useStore(stores.debug);
    /** The user can look at something else while the code waits. */
    const [isDebugInView, setDebugInView] = useState(false);
    const [selected, setSelected] = useState<Target | null>(null);
    const [drafts, setDrafts] = useState<Record<string, Draft>>({});
    /** The test case the user has opened last, and how often one was opened, which fills the form anew. */
    const [opened, setOpened] = useState<{ id: string | null; count: number }>({ id: null, count: 0 });
    const [isSetup, setSetup] = useState(false);
    const m = useMessages();

    useEffect(() => {
        const { open, refresh, checkSources, findCallers } = stores.workspace.getState();
        void open();
        // The user has built or registered something in another window. Whether that worked shows at the next start.
        const lookAgain = () => {
            if (!stores.workspace.getState().project) return;
            void refresh()
                .catch(() => {})
                .then(checkSources);
            void findCallers(true);
        };
        window.addEventListener("focus", lookAgain);
        return () => window.removeEventListener("focus", lookAgain);
    }, [stores]);
    // The code waits for nobody once this window or its environment is gone.
    useEffect(() => () => stores.debug.getState().end(), [stores]);
    useEffect(
        () =>
            stores.onConnectionChange(() => {
                const { place } = stores.workspace.getState();
                onMoved(place.status === "ready" ? place.value.environment : null, stores.capture.getState());
            }),
        [stores, onMoved],
    );

    const { place, helper } = workspace;
    const environment = place.status === "ready" ? place.value.environment : null;
    const isAllowed = place.status === "ready" && place.value.isAllowed;
    // A window that was closed while it waited for a real call could not put the settings back.
    useEffect(() => void (isAllowed && stores.capture.getState().restore()), [stores, isAllowed]);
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
    const orderOf = ({ target, inputs, record, call }: Run): Order => ({
        target: targets.find((each) => keyOf(each) === keyOf(target)) ?? target,
        inputs,
        record,
        call,
        keep: false,
    });
    const startDebug = (order: Order) => {
        setDebugInView(true);
        void debug.start(order);
    };
    const isDebugShown = isDebugInView && debug.phase !== "off";
    const known =
        cases.cases.status === "ready" && build
            ? knownCases(cases.cases.value, targets, workspace.callers.status === "ready", runs.attempts, build.builtAt)
            : [];
    const newest = capture.calls.status === "ready" && capture.step === target?.step?.id ? capture.calls.value[0] : undefined;
    const call = draft?.isReal ? (draft.call ?? newest ?? null) : null;
    /** Those are no test cases. */
    const isOfCall = shown ? Boolean(shown.call) : draft?.isReal;
    /** What the form or the run in view would send. */
    const order = shown ?? (target && draft && { target, ...draft, call });
    const key = order && orderKey(order);
    const inView = order && key && !isOfCall ? caseInView(known, opened.id, order.target, key) : null;
    const attempt = runs.attempts[key ?? ""];
    // On the computer of the user .NET writes some values in another way, so only a run in the environment says what to expect.
    const outcome =
        shown?.stops === null ? outcomeOf(shown.recording) : attempt && target && build && isCurrent(attempt, target, build.builtAt) ? attempt.outcome : null;
    const lastRun = shown?.stops === null ? null : ofProject.find(({ id }) => id === attempt?.run);
    const canBeSaved =
        order !== null &&
        !isOfCall &&
        !(order.target.step && isForEveryTable(order.target.step)) &&
        !Object.keys(prepare(order.target, order.inputs, order.record?.id ?? null).problems).length;
    const caseBox = order && cases.cases.status === "ready" && (
        <CaseBox
            key={key}
            store={cases}
            order={canBeSaved ? { of: caseTarget(order.target), inputs: order.inputs, record: order.record } : null}
            outcome={outcome}
            known={inView}
            isChanged={inView?.key !== key || !inView.order?.isFit}
            names={known.map(({ testCase }) => testCase.name)}
            onShowRun={outcome && lastRun ? () => runs.show(lastRun.id) : null}
        />
    );
    const runAll = () =>
        void runs.startAll(
            known.flatMap(({ order, testCase }) => (order?.isFit ? [{ target: order.target, inputs: order.typed, record: testCase.record }] : [])),
        );
    const select = (each: Target) => {
        setDebugInView(false);
        setSelected(each);
        setOpened({ ...opened, id: null });
        runs.show(null);
    };
    const openCase = ({ testCase, order }: KnownCase) => {
        if (!order) return;
        setDrafts({ ...drafts, [keyOf(order.target)]: { ...NEW_DRAFT, inputs: order.typed, record: testCase.record } });
        select(order.target);
        setOpened({ id: testCase.id, count: opened.count + 1 });
    };
    return (
        <div className="app">
            <Header environment={environment} build={isReady ? build : null} locale={locale} onLocale={onLocale} onChangeProject={() => setSetup(true)}>
                <AiGuide connection={isAllowed ? (environment?.name ?? null) : null} copyText={(text) => host.copyText(text)} />
                {/* A run that changes data is only started from its form, where the user confirms it. */}
                {isReady && shown && !shown.keep && !isDebugShown && (
                    <>
                        <DebugButton debug={debug} onClick={() => startDebug(orderOf(shown))} />
                        <button type="button" className="button primary large" disabled={runs.current !== null} onClick={() => void runs.start(orderOf(shown))}>
                            <Icon name="play" />
                            {runs.current ? m.form.running : m.result.again}
                        </button>
                    </>
                )}
            </Header>
            {capture.leftOn && (
                <FailureNote of={capture.leftOn} title={m.capture.leftOn} onRetry={capture.phase === "off" ? () => void capture.restore() : undefined} />
            )}
            {leftOn && environment && !(isAllowed && leftOn.address === environment.address) && <p className="notice">{m.capture.leftBehind(leftOn.name)}</p>}
            {isReady ? (
                <div className="workspace">
                    <SideList
                        workspace={workspace}
                        build={build}
                        targets={targets}
                        selected={shown || isDebugShown ? null : target}
                        runs={ofProject}
                        shown={isDebugShown ? [] : [shown, compared].flatMap((run) => run ?? [])}
                        onSelect={select}
                        debug={debug}
                        isDebugShown={isDebugShown}
                        onShowDebug={() => setDebugInView(true)}
                        onShow={(run) => {
                            setDebugInView(false);
                            setOpened({ ...opened, id: null });
                            runs.show(run.id);
                        }}
                    >
                        {areCallersKnown && (
                            <CaseList
                                store={cases}
                                cases={known}
                                selected={inView}
                                changed={workspace.changed}
                                canRun={runs.current === null && known.some(({ order }) => order?.isFit)}
                                isRunning={runs.current !== null}
                                onOpen={openCase}
                                onRunAll={runAll}
                            />
                        )}
                    </SideList>
                    {isDebugShown ? (
                        <DebugView debug={debug} />
                    ) : shown && compared ? (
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
                            debug={debug}
                            failure={runs.failure}
                            earlier={earlier.find((run) => isSameInput(run, shown)) ?? earlier[0] ?? null}
                            onCompare={(run) => runs.show(shown.id, run.id)}
                            caseBox={caseBox}
                            onChange={() => {
                                const { inputs, record, keep, call = null } = shown;
                                setDrafts({ ...drafts, [keyOf(shown.target)]: { inputs, record, keep, call, isReal: call !== null } });
                                select(shown.target);
                                setOpened({ ...opened, id: inView?.testCase.id ?? null });
                            }}
                        />
                    ) : (
                        target &&
                        draft &&
                        areCallersKnown && (
                            <>
                                <main className="run">
                                    <RunForm
                                        key={`${keyOf(target)} ${opened.count}`}
                                        target={target}
                                        environment={environment?.name ?? ""}
                                        draft={draft}
                                        onDraft={(changed) => setDrafts({ ...drafts, [keyOf(target)]: changed })}
                                        client={stores.client}
                                        runs={runs}
                                        debug={debug}
                                        onDebug={startDebug}
                                        capture={capture}
                                        call={call}
                                    />
                                    {caseBox}
                                </main>
                                {target.step && (draft.isReal || !isForEveryTable(target.step)) && <StepPanel step={target.step} draft={draft} />}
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
