import { useEffect, useId, useMemo, useState } from "react";
import { useStore } from "zustand";
import { bindToEnvironment } from "../app/boundHost";
import { createCaptureStore, type CaptureState } from "../app/captureStore";
import { createCaseStore } from "../app/caseStore";
import { createDebugStore } from "../app/debugStore";
import { createDeskStore } from "../app/deskStore";
import { enteredFor, undescribed } from "../app/draft";
import { createRunStore, isOfTarget, orderKey, type Run, type RunState } from "../app/runStore";
import { workOf } from "../app/work";
import { createWorkspaceStore, type WorkspaceHost } from "../app/workspaceStore";
import type { KnownBuild } from "../core/build";
import type { RealCall } from "../core/capture";
import { isSameFile } from "../core/debug";
import type { Environment, ProjectFiles } from "../core/ports";
import { findCode, nameOf, targetsOf, type Target } from "../core/run";
import { recordUrl } from "../core/webApi";
import { knownCases } from "./cases";
import { AiGuide } from "./components/AiGuide";
import { Header } from "./components/Header";
import { Icon } from "./components/Icon";
import { FailureNote } from "./components/LoadState";
import { PluginBar } from "./components/PluginBar";
import type { ClassCode } from "./components/RunPanel";
import { Setup } from "./components/Setup";
import { StepFacts } from "./components/StepFacts";
import { TriggerFields } from "./components/TriggerFields";
import { Workspace } from "./components/Workspace";
import { CATALOGS, MessagesContext, useMessages, type Locale } from "./i18n";

export const LANGUAGE = "language";

/** The runs of a project. */
const ofBuild = ({ runs }: RunState, build: KnownBuild | null): Run[] => runs.filter((run) => run.build.assembly === build?.assembly);

const callsOf = ({ calls }: CaptureState): RealCall[] => (calls.status === "ready" ? calls.value : []);

function createStores(host: WorkspaceHost) {
    const workspace = createWorkspaceStore(host);
    const runs = createRunStore(host, workspace.getState());
    const desk = createDeskStore();
    const capture = createCaptureStore(host, workspace, (id, call) => {
        const { build, callers } = workspace.getState();
        if (build.status !== "ready" || callers.status !== "ready") return;
        const targets = targetsOf(build.value, callers.value);
        const target = targets.find(({ step }) => step?.id === id);
        // Many can come at once, and the user may have stopped the wait since.
        const isWanted = () => capture.getState().step === id && capture.getState().phase === "waiting";
        /** The first one shows itself, and none takes the place of one the user looks at or has chosen. */
        const isAwaited = () => {
            const work = workOf(targets, desk.getState(), ofBuild(runs.getState(), build.value), runs.getState(), callsOf(capture.getState()));
            return work !== null && work.target === target && work.draft.isReal && !work.call;
        };
        if (target) void runs.getState().follow({ target, inputs: [], record: null, call }, { isWanted, isAwaited });
    });
    return {
        workspace,
        runs,
        capture,
        debug: createDebugStore(host, workspace.getState(), runs),
        cases: createCaseStore(host.localStore, workspace),
        desk,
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
    const desk = useStore(stores.desk);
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
    // Neither the code nor the environment waits for somebody who is gone.
    useEffect(() => () => void stores.capture.getState().open(null), [stores]);
    useEffect(() => () => stores.debug.getState().end(), [stores, workspace.project]);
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
    const ofProject = ofBuild(runs, build);
    const runsOf = (of: Target) => ofProject.filter((run) => isOfTarget(run, of));
    // What a class is asked for depends on what calls it.
    const work = areCallersKnown ? workOf(targets, desk, ofProject, runs, callsOf(capture)) : null;
    const realStep = isReady && work?.draft.isReal ? (work.target.step?.id ?? null) : null;
    useEffect(() => {
        const { step, open } = stores.capture.getState();
        if (step !== realStep) void open(realStep);
    }, [stores, realStep]);
    const isDebugShown = desk.isDebugInView && debug.phase !== "off";

    const code = useCode(host.files, build, work?.target.className ?? null);
    const files = work?.shown ? Object.keys(work.shown.sources) : code ? [code.file] : [];
    /** Those the user can see. One in the file of another class would only surprise. */
    const stops = work?.draft.keep ? 0 : debug.breakpoints.filter(({ file }) => files.some((each) => isSameFile(each, file))).length;

    const known =
        cases.cases.status === "ready" && build
            ? knownCases(cases.cases.value, targets, workspace.callers.status === "ready", runs.attempts, build.builtAt)
            : [];
    const canStart =
        work !== null &&
        !runs.current &&
        !(work.draft.isReal && !work.call) &&
        !(work.draft.keep && !work.isConfirmed) &&
        // Its result would come up behind the code that waits.
        !isDebugShown &&
        !(stops > 0 && debug.phase !== "off");
    const start = () => {
        // The Enter key gets here without the button.
        if (!canStart) return;
        const { target, order, draft } = work;
        desk.check(target);
        if (work.isWrong) return;
        desk.begin(stops > 0);
        if (stops) void debug.start({ ...order, keep: false });
        else void runs.start({ ...order, keep: draft.keep });
    };
    const select = (target: Target) => {
        desk.show(target);
        const chosen = workOf(targets, stores.desk.getState(), ofProject, runs, callsOf(capture));
        // What stands on the left belongs to it.
        const run = ofProject.find((each) => isOfTarget(each, target) && orderKey(each) === chosen?.key);
        if (run) runs.show(run.id);
    };
    const openRecord = async (table: string, id: string) => {
        if (environment) await host.openPage(recordUrl(environment.address, table, id));
    };
    const startLabel = runs.current
        ? m.form.running
        : work?.draft.keep
          ? m.form.startKeep
          : stops
            ? m.debug.start(stops)
            : work?.draft.isReal && runs.attempts[work.key]
              ? m.calls.again
              : m.form.start;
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
                        selected={work?.target ?? null}
                        isAsking={work?.isUnchosen === true && targets.length > 1}
                        tried={work?.tried ?? null}
                        keep={work?.draft.keep ?? false}
                        lastRunOf={(of) => runsOf(of)[0]}
                        onSelect={select}
                        isTriggerOpen={work !== null && !work.target.api && !work.target.step && work.tried.step?.table === null}
                        trigger={
                            work && (
                                <div className="when-details">
                                    {!work.target.step && (
                                        <TriggerFields
                                            client={stores.client}
                                            draft={work.draft}
                                            isTableMissing={work.isChecked && work.problems.table === "trigger"}
                                            onDraft={(draft) => desk.enter(work.target, draft)}
                                        />
                                    )}
                                    {work.tried.step && work.tried.step.table !== null && <StepFacts step={work.tried.step} draft={work.draft} />}
                                </div>
                            )
                        }
                    >
                        {debug.order && !isDebugShown && (
                            <button
                                type="button"
                                className="button"
                                onClick={() =>
                                    debug.order && desk.show(undescribed(debug.order.target).target, { draft: enteredFor(debug.order), isDebugInView: true })
                                }
                            >
                                <Icon name={debug.phase === "stopped" ? "pause" : "play"} />
                                {next && debug.phase === "stopped" ? m.debug.waits(nameOf(debug.order.target), next.line) : m.debug.running}
                            </button>
                        )}
                        {work && (
                            <button
                                type="submit"
                                form={formId}
                                className="button primary large start"
                                title={(stops > 0 || isDebugShown) && debug.phase !== "off" ? m.debug.oneAtATime : undefined}
                                disabled={!canStart}
                            >
                                <Icon name="play" />
                                {startLabel}
                            </button>
                        )}
                    </PluginBar>
                    {work && (
                        <Workspace
                            work={work}
                            desk={desk}
                            runs={runs}
                            ofProject={ofProject}
                            debug={debug}
                            isDebugShown={isDebugShown}
                            capture={capture}
                            cases={cases}
                            known={known}
                            client={stores.client}
                            build={build}
                            environment={environment?.name ?? ""}
                            code={code}
                            stops={stops}
                            changed={workspace.changed}
                            formId={formId}
                            onStart={start}
                            onOpenRecord={openRecord}
                        />
                    )}
                </>
            ) : (
                <Setup workspace={workspace} onBack={isSetup ? () => setSetup(false) : null} />
            )}
        </div>
    );
}
