/** The form of what is about to run, with the record and what the plug-in gets beside it. */
import { useState, type ComponentProps, type ReactNode } from "react";
import { isChangeStep, isForEveryTable, loadValues } from "../../core/change";
import { loadColumns } from "../../core/columns";
import { asInput } from "../draft";
import { useMessages } from "../i18n";
import { useQuery } from "../query";
import { LoadState } from "./LoadState";
import { RecordPanel } from "./RecordPanel";
import { RunForm } from "./RunForm";
import { StepPanel } from "./StepPanel";

interface Props extends Omit<ComponentProps<typeof RunForm>, "columns" | "values"> {
    /** Below the form. */
    children: ReactNode;
}

type View = "record" | "gets";

export function FormView({ children, ...form }: Props) {
    const m = useMessages();
    const [view, setView] = useState<View>("record");
    const { target, draft, client, onDraft } = form;
    const { step } = target;
    const { record, inputs, isReal } = draft;
    const change = isChangeStep(step) && !isReal ? step : null;
    const isNew = change?.message === "Create";
    const about = change && !isNew && record ? { table: change.table, id: record.id } : null;
    const values = useQuery(({ table, id }: { table: string; id: string }) => loadValues(client, table, id), about, true);
    const columns = useQuery(
        ({ table, isNew }: { table: string; isNew: boolean }) => loadColumns(client, table, isNew),
        change && change.message !== "Delete" ? { table: change.table, isNew } : null,
    );
    const known = columns.answer.status === "ready" ? columns.answer.value : [];
    const isRecord = about !== null && view === "record";
    const addColumn = (name: string) => {
        const column = known.find((each) => each.name === name);
        if (!column || inputs.some((input) => input.name === name)) return;
        const free = inputs.findIndex((input) => !input.name);
        const added = asInput(column);
        onDraft({ ...draft, inputs: free < 0 ? [...inputs, added] : inputs.with(free, added) });
    };
    const segment = (each: View, text: string) => (
        <button type="button" aria-pressed={view === each} onClick={() => setView(each)}>
            {text}
        </button>
    );
    return (
        <>
            <main className="run">
                <RunForm {...form} columns={columns} values={values} />
                {children}
            </main>
            {step && (isReal || !isForEveryTable(step)) && (
                <aside className="panel values" aria-label={isRecord ? m.step.record : m.step.gets}>
                    {about && (
                        <div className="segments" role="group" aria-label={m.step.beside}>
                            {segment("record", m.step.record)}
                            {segment("gets", m.step.gets)}
                        </div>
                    )}
                    {isRecord ? (
                        <RecordPanel
                            values={values}
                            changed={inputs.map(({ name }) => name)}
                            canChange={(name) => known.some((column) => column.name === name)}
                            onChange={addColumn}
                        />
                    ) : (
                        <>
                            {values.answer.status === "failed" && <LoadState of={values.answer} onRetry={values.askAgain} />}
                            <StepPanel step={step} draft={draft} />
                        </>
                    )}
                </aside>
            )}
        </>
    );
}
