import { useEffect, useId, useMemo, useState } from "react";
import { useStore, type StoreApi } from "zustand";
import { bindToEnvironment } from "../app/boundHost";
import { createCaptureStore, type CaptureState } from "../app/captureStore";
import { createCaseStore } from "../app/caseStore";
import { createDebugStore } from "../app/debugStore";
import { createRunStore, earlierRuns, isOfTarget, isSameInput, keyOf as orderKey, type Attempt, type Run } from "../app/runStore";
import { createWorkspaceStore, type WorkspaceHost } from "../app/workspaceStore";
import type { KnownBuild } from "../core/build";
import type { RealCall } from "../core/capture";
import { caseTarget } from "../core/cases";
import type { Environment, ProjectFiles } from "../core/ports";
import { findCode, idOf, nameOf, prepare, targetsOf, type Target } from "../core/run";
import { triggerOf } from "../core/steps";
import { recordUrl } from "../core/webApi";
import { caseInView, isCurrent, knownCases, type KnownCase } from "./cases";
import { AiGuide } from "./components/AiGuide";
import { CaseBox } from "./components/CaseBox";
import { CaseList } from "./components/CaseList";
import { CompareView } from "./components/CompareView";
import { Header } from "./components/Header";
import { History } from "./components/History";
import { Icon } from "./components/Icon";
import { InputPanel } from "./components/InputPanel";
import { FailureNote } from "./components/LoadState";
import { PluginBar } from "./components/PluginBar";
import { RunPanel, type ClassCode } from "./components/RunPanel";
import { Setup } from "./components/Setup";
import { StepFacts } from "./components/StepFacts";
import { TriggerFields } from "./components/TriggerFields";
import { asDescribed, draftFor, keyOf, NEW_DRAFT, undescribed, type Draft } from "./draft";
import { CATALOGS, MessagesContext, useMessages, type Locale } from "./i18n";

export const LANGUAGE = "language";

function createStores(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    const runs = createRunStore(host, workspace.getState());
    const capture: StoreApi<CaptureState> = createCaptureStore(host, workspace, (id, call) => {
        const { build, callers } = workspace.getState();
        if (build.status !== "ready" || callers.status !== "ready") return;
        const target = targetsOf(build.value, callers.value).find(({ step }) => step?.id === id);
        if (target) void runs.getState().follow({ target, inputs: [], record: null, call }, () => capture.getState().step === id);
    });
    return {
        workspace,
        runs,
        capture,
        debug: createDebugStore(host, workspace.getState(), runs),
        cases: createCaseStore(host.localStore, workspace),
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

/** The code of a class of the build, as it is on the disk now. */
function useCode(files: ProjectFiles, build: KnownBuild | null, className: string | null): ClassCode | null {
    const [found, setFound] = useState<{ className: string; code: ClassCode | null } | null>(null);
    useEffect(() => {
        if (!build || !className) return;
        let isWanted = true;
        const look = () =>
            void findCode(files, build, className)
                .catch(() => null)
                .then((code) => isWanted && setFound({ className, code }));
        look();
        window.addEventListener("focus", look);
        return () => {
            isWanted = false;
            window.removeEventListener("focus", look);
        };
    }, [files, build, className]);
    return found?.className === className ? found.code : null;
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
    /** The saved inputs the user has opened last. */
    const [opened, setOpened] = useState<string | null>(null);
    /** Where the user has tried to start, so that problems show from now on. */
    const [checked, setChecked] = useState<string | null>(null);
    /** The user wants to change data for good, for this one run. */
    const [isConfirmed, setConfirmed] = useState(false);
    const [isHistoryOpen, setHistoryOpen] = useState(false);
    const formId = useId();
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
    // A class that nothing called may have got a Custom API or a step since.
    const target =
        targets.find((each) => selected && idOf(each) === idOf(selected)) ??
        targets.find(({ className }) => className === selected?.className) ??
        targets[0] ??
        null;
    const draft = target ? draftFor(target, drafts) : NEW_DRAFT;
    /** The target with what the user has described for it. */
    const tried = target && asDescribed(target, draft);
    const setDraft = (changed: Draft) => {
        if (target) setDrafts({ ...drafts, [keyOf(target)]: changed });
    };
    const ofProject = runs.runs.filter((run) => run.build.assembly === build?.assembly);
    const runsOf = (of: Target) => ofProject.filter((run) => isOfTarget(run, of));
    const ofTarget = target ? runsOf(target) : [];
    const shown = ofTarget.find(({ id }) => id === runs.shown) ?? null;
    const earlier = shown ? earlierRuns(ofTarget, shown) : [];
    /** The same with the build before. What a correction has done shows between the two. */
    const before = shown && (earlier.find((run) => isSameInput(run, shown) && run.build.builtAt !== shown.build.builtAt) ?? null);
    const compared = earlier.find(({ id }) => id === runs.comparedWith) ?? null;
    const isDebugShown = isDebugInView && debug.phase !== "off";

    const code = useCode(host.files, build, target?.className ?? null);
    const files = new Set([...(code ? [code.file] : []), ...Object.keys(shown?.sources ?? {})]);
    /** Those the user can see. One in the file of another class would only surprise. */
    const stops = draft.keep ? 0 : debug.breakpoints.filter(({ file }) => files.has(file)).length;

    const known =
        cases.cases.status === "ready" && build
            ? knownCases(cases.cases.value, targets, workspace.callers.status === "ready", runs.attempts, build.builtAt)
            : [];
    const order = tried && { target: tried, inputs: draft.inputs, record: draft.record, call: draft.isReal ? draft.call : null };
    const key = order && orderKey(order);
    const problems = order && !draft.isReal ? prepare(order.target, order.inputs, order.record?.id ?? null).problems : {};
    const isWrong = Object.keys(problems).length > 0;
    const isChecked = target !== null && checked === keyOf(target);
    const inView = order && key && !draft.isReal ? caseInView(known, opened, order.target, key) : null;
    const attempt = runs.attempts[key ?? ""];
    const isSame = shown !== null && orderKey(shown) === key;
    // On the computer of the user .NET writes some values in another way, so only a run in the environment says what to expect.
    const outcome = attempt && tried && build && isCurrent(attempt, tried, build.builtAt) ? attempt.outcome : null;
    const lastRun = ofTarget.find(({ id }) => id === attempt?.run);
    const attemptOf = (call: RealCall): Attempt | undefined => (tried ? runs.attempts[orderKey({ target: tried, inputs: [], record: null, call })] : undefined);

    const select = (each: Target) => {
        setDebugInView(false);
        setConfirmed(false);
        setSelected(each);
        setOpened(null);
        runs.show(runsOf(each)[0]?.id ?? null);
    };
    // The first real call has opened itself, so it is the one that is chosen.
    const followed = draft.isReal && !draft.call ? shown?.call : null;
    const call = draft.call ?? followed ?? null;
    const canStart = !runs.current && !(draft.isReal && !call) && !(draft.keep && !isConfirmed) && !(stops > 0 && debug.phase !== "off");
    const start = () => {
        // The Enter key gets here without the button.
        if (!target || !order || !canStart) return;
        setChecked(keyOf(target));
        if (isWrong) return;
        // For this one run only.
        setConfirmed(false);
        if (!stops) return void runs.start({ ...order, keep: draft.keep });
        setDebugInView(true);
        void debug.start({ ...order, keep: false });
    };
    /** Its inputs come back with it, so that both sides belong together. */
    const showRun = ({ id, target: of, inputs, record, call = null }: Run) => {
        if (!target) return;
        const trigger = triggerOf(of.step) ?? draft.trigger;
        // A run that keeps its data is only started after the user has said so again.
        setDraft({ inputs, record, call, trigger: target.api || target.step || of.step ? trigger : null, isReal: call !== null, keep: false });
        setDebugInView(false);
        setOpened(null);
        setConfirmed(false);
        runs.show(id);
    };
    const openCase = ({ testCase, order, key }: KnownCase) => {
        if (!order) return;
        const { target: of, trigger } = undescribed(order.target);
        setDrafts({ ...drafts, [keyOf(of)]: { ...NEW_DRAFT, inputs: order.typed, record: testCase.record, trigger } });
        setSelected(of);
        setDebugInView(false);
        setConfirmed(false);
        setOpened(testCase.id);
        const last = runs.attempts[key ?? ""]?.run ?? runsOf(of)[0]?.id;
        runs.show(last ?? null);
    };
    const openCall = (call: RealCall) => {
        setDraft({ ...draft, call });
        setDebugInView(false);
        const run = attemptOf(call)?.run;
        if (run != null) runs.show(run);
    };
    const runAll = () =>
        void runs.startAll(
            known.flatMap(({ order, testCase }) => (order?.isFit ? [{ target: order.target, inputs: order.typed, record: testCase.record }] : [])),
        );
    const openRecord = async (table: string, id: string) => {
        if (environment) await host.openPage(recordUrl(environment.address, table, id));
    };
    const label = runs.current ? m.form.running : draft.keep ? m.form.startKeep : stops ? m.debug.start(stops) : draft.isReal ? m.calls.again : m.form.start;
    const next = debug.place?.recording.steps[debug.place.open[0]?.step ?? -1];
    return (
        <div className="app">
            <Header environment={environment} build={isReady ? build : null} locale={locale} onLocale={onLocale} onChangeProject={() => setSetup(true)}>
                <AiGuide copyText={(text) => host.copyText(text)} />
            </Header>
            {capture.leftOn && (
                <FailureNote of={capture.leftOn} title={m.capture.leftOn} onRetry={capture.phase === "off" ? () => void capture.restore() : undefined} />
            )}
            {leftOn && environment && !(isAllowed && leftOn.address === environment.address) && <p className="notice">{m.capture.leftBehind(leftOn.name)}</p>}
            {isReady ? (
                <>
                    <PluginBar
                        build={build}
                        callers={workspace.callers}
                        onFindCallers={() => void workspace.findCallers()}
                        environment={environment?.name ?? ""}
                        targets={targets}
                        selected={areCallersKnown ? target : null}
                        isAsking={!selected && targets.length > 1}
                        tried={tried}
                        keep={draft.keep}
                        lastRunOf={(of) => runsOf(of)[0]}
                        onSelect={select}
                        isTriggerOpen={target !== null && !target.api && !target.step && tried?.step?.table === null}
                        trigger={
                            tried && (
                                <div className="when-details">
                                    {!target.step && (
                                        <TriggerFields
                                            client={stores.client}
                                            draft={draft}
                                            isTableMissing={isChecked && problems.table === "trigger"}
                                            onDraft={setDraft}
                                        />
                                    )}
                                    {tried.step && tried.step.table !== null && <StepFacts step={tried.step} draft={draft} />}
                                </div>
                            )
                        }
                    >
                        {debug.order && !isDebugShown && (
                            <button
                                type="button"
                                className="button"
                                onClick={() => {
                                    if (debug.order) setSelected(undescribed(debug.order.target).target);
                                    setDebugInView(true);
                                }}
                            >
                                <Icon name={debug.phase === "stopped" ? "pause" : "play"} />
                                {next && debug.phase === "stopped" ? m.debug.waits(nameOf(debug.order.target), next.line) : m.debug.running}
                            </button>
                        )}
                        {target && areCallersKnown && (
                            <button
                                type="submit"
                                form={formId}
                                className="button primary large start"
                                title={stops > 0 && debug.phase !== "off" ? m.debug.oneAtATime : undefined}
                                disabled={!canStart}
                            >
                                <Icon name="play" />
                                {label}
                            </button>
                        )}
                    </PluginBar>
                    {target && tried && areCallersKnown && (
                        <div className="workspace">
                            <InputPanel
                                id={formId}
                                target={tried}
                                client={stores.client}
                                environment={environment?.name ?? ""}
                                draft={draft}
                                problems={isChecked ? problems : {}}
                                isConfirmed={isConfirmed}
                                onDraft={(changed) => {
                                    setDraft(changed);
                                    if (changed.keep !== draft.keep) setConfirmed(false);
                                }}
                                onConfirm={setConfirmed}
                                onOpenRecord={openRecord}
                                onStart={start}
                                capture={capture}
                                attemptOf={attemptOf}
                                runs={ofTarget}
                                call={call}
                                onCall={openCall}
                            >
                                <CaseList
                                    store={cases}
                                    cases={known}
                                    selected={inView}
                                    changed={workspace.changed}
                                    canRun={runs.current === null && known.some(({ order }) => order?.isFit)}
                                    isRunning={runs.current !== null}
                                    className={target.className}
                                    onOpen={openCase}
                                    onRunAll={runAll}
                                >
                                    {order && cases.cases.status === "ready" && (
                                        <CaseBox
                                            key={key}
                                            store={cases}
                                            order={isWrong ? null : { of: caseTarget(order.target), inputs: order.inputs, record: order.record }}
                                            outcome={outcome}
                                            known={inView}
                                            isChanged={inView?.key !== key || !inView.order?.isFit}
                                            names={known.map(({ testCase }) => testCase.name)}
                                            onShowRun={outcome && lastRun && lastRun !== shown ? () => runs.show(lastRun.id) : null}
                                        />
                                    )}
                                </CaseList>
                            </InputPanel>
                            {shown && compared && !isDebugShown ? (
                                <CompareView
                                    before={compared}
                                    after={shown}
                                    earlier={earlier}
                                    failure={runs.failure}
                                    onBefore={(run) => runs.show(shown.id, run.id)}
                                    onBack={() => runs.show(shown.id)}
                                />
                            ) : (
                                <RunPanel
                                    run={shown}
                                    isStale={!isSame && !followed}
                                    isNewBuild={earlier[0] !== undefined && earlier[0].build.builtAt !== shown?.build.builtAt}
                                    before={before}
                                    onCompare={(run) => shown && runs.show(shown.id, run.id)}
                                    isBeforeEnded={debug.ended !== null && idOf(debug.ended.target) === idOf(target) && debug.ended.at > (shown?.at ?? 0)}
                                    isRunning={runs.current !== null}
                                    isDebugged={isDebugShown}
                                    debug={debug}
                                    onOpenRecord={openRecord}
                                    code={code}
                                    failure={runs.failure}
                                    environment={environment?.name ?? ""}
                                    stops={stops}
                                    actions={
                                        ofTarget.length > 0 && (
                                            <button
                                                type="button"
                                                className="button bare"
                                                aria-expanded={isHistoryOpen}
                                                onClick={() => setHistoryOpen(!isHistoryOpen)}
                                            >
                                                <Icon name="history" />
                                                {m.list.runs}
                                            </button>
                                        )
                                    }
                                >
                                    {isHistoryOpen && (
                                        <History
                                            runs={ofTarget}
                                            shown={shown}
                                            earlier={earlier}
                                            onShow={showRun}
                                            onCompare={(run) => shown && runs.show(shown.id, run.id)}
                                        />
                                    )}
                                </RunPanel>
                            )}
                        </div>
                    )}
                </>
            ) : (
                <Setup workspace={workspace} onBack={isSetup ? () => setSetup(false) : null} />
            )}
        </div>
    );
}
