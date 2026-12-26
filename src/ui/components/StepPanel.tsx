/** What a step gets from Dataverse, and what a trial of it leaves out. */
import { isChangeStep, listensTo } from "../../core/change";
import { IMAGE_TYPES, STAGES, type PluginStep } from "../../core/steps";
import type { Draft } from "../draft";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";

export function StepPanel({ step, draft }: { step: PluginStep; draft: Draft }) {
    const m = useMessages().step;
    const { message, stage, images, userId, isActive, isAsync, filter } = step;
    const names = draft.inputs.flatMap(({ name }) => (name ? [name] : []));
    const facts: Array<[string, string]> = [
        ["Message", message],
        ["Stage", `${STAGES[stage]}, ${stage}`],
        ["Target", isChangeStep(step) && message !== "Delete" ? m.count(names.length) : m.reference],
        ...images.map(({ alias, type, columns }): [string, string] => [`${IMAGE_TYPES[type]} "${alias}"`, columns ? m.count(columns.length) : m.allColumns]),
        [m.user, userId ? m.otherUser : m.me],
    ];
    const isChange = isChangeStep(step);
    const notes: Array<[string, string]> = [
        [m.nothingStays, !isChange ? m.operationMissing(message) : stage === "PostOperation" ? m.afterSaving : m.beforeSaving],
        ...(isAsync ? [[m.async, m.asyncHint] as [string, string]] : []),
        [m.alone, m.aloneHint],
    ];
    return (
        <aside className="panel values" aria-label={m.gets}>
            <section className="stack">
                <h2>{m.gets}</h2>
                <dl className="facts">
                    {facts.map(([name, value]) => (
                        <div key={name}>
                            <dt>{name}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            </section>
            {!isActive && <p className="notice">{m.isOff}</p>}
            {isChange && names.length > 0 && !listensTo(step, names) && <p className="notice">{m.notCalled(filter.join(", "))}</p>}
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
