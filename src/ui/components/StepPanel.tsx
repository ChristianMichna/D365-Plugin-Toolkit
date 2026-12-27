/** What a step gets from Dataverse, and what a trial of it leaves out. */
import { isChangeStep } from "../../core/change";
import { changesRecord, imagesOf, lacksOf, namesRecord, runsAsSystem, STAGES, type PluginStep } from "../../core/steps";
import type { Draft } from "../draft";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";

export function StepPanel({ step, draft }: { step: PluginStep; draft: Draft }) {
    const { step: m, capture, types } = useMessages();
    const { message, stage, userId, isAsync } = step;
    const { isReal } = draft;
    const isChange = isChangeStep(step);
    const named = draft.inputs.filter(({ name }) => name);
    // The form asks for the record of a change before anything runs.
    const images = imagesOf(step, isChange || namesRecord(named));
    const missing = images.filter(({ isMissing }) => isMissing);
    const countOf = (columns: string[] | null) => (columns ? m.count(columns.length) : m.allColumns);
    // Dataverse fills in the target from the moment it opens the transaction, the id of a known record also before that.
    const columns = message === "Create" && stage === "PreValidation" ? m.count(named.length) : m.withOthers(named.length);
    const inputs = isChange ? [["Target", message === "Delete" ? m.reference : columns] as const] : named.map(({ name, type }) => [name, types[type]] as const);
    const imageFacts = images.map(({ alias, moment, columns, isMissing }) => [`${moment} "${alias}"`, isMissing ? m.missing : countOf(columns)] as const);
    const facts = [
        [m.registered, step.name],
        ["Message", message],
        ...(message === "Update" ? [[m.listens, step.filter.join(", ") || m.everyChange] as const] : []),
        ["Stage", `${STAGES[stage]}, ${stage}`],
        ...(isReal ? [] : [...inputs, ...imageFacts, [m.user, runsAsSystem(step) ? m.system : userId ? m.otherUser : m.me] as const]),
    ] as const;
    const beforeSaving = message === "Delete" ? m.beforeDelete : m.beforeSaving;
    const afterSaving = isReal ? capture.afterSaving : m.afterSaving;
    const what = !isChange && !isReal ? m.operationMissing(message) : stage === "PostOperation" ? afterSaving : beforeSaving;
    const lacks = lacksOf(step);
    const notes: Array<[string, string]> = [
        ...(isReal ? [[capture.same, capture.sameHint] as [string, string]] : []),
        ...(isReal && !changesRecord(message) ? [] : [[m.nothingStays, what] as [string, string]]),
        ...(isReal ? [[capture.now, capture.nowHint] as [string, string]] : []),
        ...(lacks && !isReal ? [[m.lacks, m.lacksHint[lacks]] as [string, string]] : []),
        ...(missing.length && !isReal ? [[m.missingImages, m.missingHint] as [string, string]] : []),
        ...(isAsync ? [[m.async, m.asyncHint] as [string, string]] : []),
        [m.alone, m.aloneHint],
    ];
    return (
        <aside className="panel values" aria-label={m.gets}>
            <section className="stack">
                <h2>{m.gets}</h2>
                <dl className="facts">
                    {facts.map(([name, value], index) => (
                        // The user may name two inputs the same.
                        <div key={index}>
                            <dt>{name}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            </section>
            <section className="stack">
                <h2>{m.goodToKnow}</h2>
                {notes.map(([title, text]) => (
                    <div key={title} className="note">
                        <Icon name="info" />
                        <span>
                            <strong>{title}</strong>
                            <span className="hint">{text}</span>
                        </span>
                    </div>
                ))}
            </section>
        </aside>
    );
}
