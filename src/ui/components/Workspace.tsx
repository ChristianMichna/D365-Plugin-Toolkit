/** Below the bar: the inputs on the left, the run with its code on the right. */
import { useState } from "react";
import type { CaptureState } from "../../app/captureStore";
import type { CaseState } from "../../app/caseStore";
import type { DebugState } from "../../app/debugStore";
import type { DeskState } from "../../app/deskStore";
import { enteredFor, NEW_DRAFT, undescribed } from "../../app/draft";
import { orderKey, type Run, type RunState } from "../../app/runStore";
import { beforeCorrection, type Work } from "../../app/work";
import type { KnownBuild } from "../../core/build";
import type { RealCall } from "../../core/capture";
import { caseTarget } from "../../core/cases";
import type { DataverseClient } from "../../core/ports";
import { idOf } from "../../core/run";
import { caseInView, isCurrent, type KnownCase } from "../cases";
import { useMessages } from "../i18n";
import { CaseBox } from "./CaseBox";
import { CaseList } from "./CaseList";
import { CompareView } from "./CompareView";
import { History } from "./History";
import { Icon } from "./Icon";
import { InputPanel } from "./InputPanel";
import type { OpenRecordPage } from "./OpenRecord";
import { RunPanel, type ClassCode } from "./RunPanel";

interface Props {
    work: Work;
    desk: DeskState;
    runs: RunState;
    /** Those of the project. */
    ofProject: Run[];
    debug: DebugState;
    isDebugShown: boolean;
    capture: CaptureState;
    cases: CaseState;
    known: KnownCase[];
    client: DataverseClient;
    build: KnownBuild;
    environment: string;
    code: ClassCode | null;
    /** How many breakpoints the next run would stop at. */
    stops: number;
    /** The code is newer than the build. */
    changed: string[];
    formId: string;
    onStart: () => void;
    onOpenRecord: OpenRecordPage;
}

export function Workspace({ work, desk, runs, ofProject, debug, isDebugShown, capture, cases, known, build, environment, stops, ...rest }: Props) {
    const { client, code, changed, formId, onStart, onOpenRecord } = rest;
    const m = useMessages();
    const [isHistoryOpen, setHistoryOpen] = useState(false);
    const { target, tried, draft, order, key, shown, earlier, compared } = work;

    const inView = draft.isReal ? null : caseInView(known, desk.openedCase, tried, key);
    const attempt = runs.attempts[key];
    // On the computer of the user .NET writes some values in another way, so only a run in the environment says what to expect.
    const outcome = attempt && isCurrent(attempt, tried, build.builtAt) ? attempt.outcome : null;
    const lastRun = work.runs.find(({ id }) => id === attempt?.run);
    const attemptOf = (call: RealCall) => runs.attempts[orderKey({ target: tried, inputs: [], record: null, call })];

    /** Its inputs come back with it, so that both sides belong together. */
    const showRun = (run: Run) => {
        desk.show(target, { draft: enteredFor(run) });
        runs.fail(null);
        runs.show(run.id);
    };
    const showCall = (call: RealCall) => {
        desk.show(target, { draft: { ...draft, call } });
        const run = work.runs.find(({ id }) => id === attemptOf(call)?.run);
        if (run) runs.show(run.id);
    };
    const showCase = ({ testCase, order, key }: KnownCase) => {
        if (!order) return;
        const { target, trigger } = undescribed(order.target);
        desk.show(target, { openedCase: testCase.id, draft: { ...NEW_DRAFT, inputs: order.typed, record: testCase.record, trigger } });
        const run = ofProject.find(({ id }) => id === runs.attempts[key ?? ""]?.run);
        if (run) runs.show(run.id);
    };
    const runAll = () =>
        void runs.startAll(
            known.flatMap(({ order, testCase }) => (order?.isFit ? [{ target: order.target, inputs: order.typed, record: testCase.record }] : [])),
        );
    const failure = runs.failure && orderKey(runs.failure.order) === key ? runs.failure : null;
    const changedRun = work.changed?.run;
    const compare = (run: Run) => shown && runs.show(shown.id, run.id);
    return (
        <div className="workspace">
            <InputPanel
                id={formId}
                target={tried}
                client={client}
                environment={environment}
                draft={draft}
                problems={work.isChecked ? work.problems : {}}
                isConfirmed={work.isConfirmed}
                onDraft={(changed) => desk.enter(target, changed)}
                onConfirm={(isConfirmed) => desk.confirm(target, isConfirmed)}
                onOpenRecord={onOpenRecord}
                onStart={onStart}
                capture={capture}
                attemptOf={attemptOf}
                runs={work.runs}
                call={work.call}
                onCall={showCall}
            >
                <CaseList
                    store={cases}
                    cases={known}
                    selected={inView}
                    changed={changed}
                    canRun={runs.current === null && known.some(({ order }) => order?.isFit)}
                    isRunning={runs.current !== null}
                    className={target.className}
                    onOpen={showCase}
                    onRunAll={runAll}
                >
                    {cases.cases.status === "ready" && (
                        <CaseBox
                            key={key}
                            store={cases}
                            order={work.isWrong ? null : { of: caseTarget(order.target), inputs: order.inputs, record: order.record }}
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
                <CompareView before={compared} after={shown} earlier={earlier} failure={failure} onBefore={compare} onBack={() => runs.show(shown.id)} />
            ) : (
                <RunPanel
                    className={target.className}
                    run={shown}
                    isStale={work.isStale}
                    isNewBuild={earlier[0] !== undefined && earlier[0].build.builtAt !== shown?.build.builtAt}
                    before={beforeCorrection(work)}
                    onCompare={compare}
                    hasOldValues={work.changed !== null}
                    onShowChanged={changedRun ? () => showRun(changedRun) : null}
                    isBeforeEnded={
                        debug.ended !== null &&
                        idOf(debug.ended.target) === idOf(tried) &&
                        // Not every earlier run the user opens.
                        shown?.id === work.runs[0]?.id &&
                        debug.ended.at > (shown?.at ?? 0)
                    }
                    isRunning={runs.isAwaited && runs.current !== null && idOf(runs.current.target) === idOf(tried)}
                    isDebugged={isDebugShown}
                    isOtherDebugged={debug.order !== null && orderKey(debug.order) !== key}
                    debug={debug}
                    onOpenRecord={onOpenRecord}
                    code={code}
                    failure={failure}
                    environment={environment}
                    stops={stops}
                    actions={
                        work.runs.length > 0 && (
                            <button type="button" className="button bare" aria-expanded={isHistoryOpen} onClick={() => setHistoryOpen(!isHistoryOpen)}>
                                <Icon name="history" />
                                {m.list.runs}
                            </button>
                        )
                    }
                >
                    {isHistoryOpen && <History runs={work.runs} shown={shown} earlier={earlier} onShow={showRun} onCompare={compare} />}
                </RunPanel>
            )}
        </div>
    );
}
