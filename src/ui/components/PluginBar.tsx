/** Above everything: which class runs, when it runs, and the one button that starts it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Loadable } from "../../app/loadable";
import type { Run } from "../../app/runStore";
import type { KnownBuild } from "../../core/build";
import { idOf, nameOf, type Callers, type Target } from "../../core/run";
import type { PluginStep } from "../../core/steps";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";
import { LoadState } from "./LoadState";

/** What tells a step from others that stand for the same change: the first of these that none of them shares. */
function differenceOf(step: PluginStep, targets: Target[], m: Messages["step"]): string | null {
    const steps = targets.flatMap((target) => target.step ?? []);
    const twins = steps.filter((each) => nameOf(each) === nameOf(step) && (["message", "table", "stage"] as const).every((key) => each[key] === step[key]));
    if (twins.length < 2) return null;
    const facts = (of: PluginStep) => [of.filter.join(", ") || m.everyChange, of.className, of.name, of.id];
    return facts(step).find((fact, index) => twins.filter((each) => facts(each)[index] === fact).length === 1) ?? null;
}

interface MenuProps {
    targets: Target[];
    selected: Target;
    /** The user has not chosen one yet: then the list is open, so that nobody takes the first class for their own. */
    isAsking: boolean;
    /** Whether the environment has told what is registered. */
    isKnown: boolean;
    /** The last run of a class. */
    lastRunOf: (target: Target) => Run | undefined;
    onSelect: (target: Target) => void;
}

function ClassMenu({ targets, selected, isAsking, isKnown, lastRunOf, onSelect }: MenuProps) {
    const m = useMessages();
    const [isOpen, setOpen] = useState(isAsking);
    const menu = useRef<HTMLDivElement>(null);
    const opener = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!isOpen) return;
        const onPointerDown = ({ target }: PointerEvent) => {
            if (target instanceof Node && !menu.current?.contains(target)) setOpen(false);
        };
        // On the document, because the list is open at first without the focus.
        const onKeyDown = ({ key }: KeyboardEvent) => {
            if (key !== "Escape") return;
            setOpen(false);
            opener.current?.focus();
        };
        document.addEventListener("pointerdown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("pointerdown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [isOpen]);
    const outcomeOf = (target: Target) => {
        const crash = lastRunOf(target)?.recording.crash;
        if (crash === undefined) return null;
        return crash ? { text: m.list.failed, tone: "bad" } : { text: m.list.good, tone: "good" };
    };
    const group = (title: string, of: Target[]) =>
        of.length > 0 && (
            <div className="stack tight" role="group" aria-label={title}>
                <span className="label">{title}</span>
                {of.map((target) => {
                    const outcome = outcomeOf(target);
                    const { api, step } = target;
                    const detail = step ? `${m.step.on(step.message, step.table)}, ${step.stage}` : (api?.name ?? target.className);
                    return (
                        <button
                            key={idOf(target)}
                            type="button"
                            className="row"
                            aria-pressed={target === selected}
                            onClick={() => {
                                onSelect(target);
                                setOpen(false);
                                opener.current?.focus();
                            }}
                        >
                            <span className="row-text">
                                <span>{nameOf(target)}</span>
                                <span className="secondary whole">{[detail, step && differenceOf(step, targets, m.step)].filter(Boolean).join(", ")}</span>
                            </span>
                            {outcome && (
                                <>
                                    <span className={`light ${outcome.tone}`} />
                                    <span className="secondary">{outcome.text}</span>
                                </>
                            )}
                        </button>
                    );
                })}
            </div>
        );
    return (
        <div ref={menu} className="menu">
            <h1>
                <button ref={opener} type="button" className="button large" aria-expanded={isOpen} title={m.list.choose} onClick={() => setOpen(!isOpen)}>
                    <span className="name">{nameOf(selected)}</span>
                    <Icon name="down" />
                </button>
            </h1>
            {isOpen && (
                <div className="panel popup" role="group" aria-label={m.list.title}>
                    {group(
                        m.list.steps,
                        targets.filter(({ step }) => step),
                    )}
                    {group(
                        m.list.customApis,
                        targets.filter(({ api }) => api),
                    )}
                    {group(
                        isKnown ? m.list.others : m.list.classes,
                        targets.filter(({ api, step }) => !api && !step),
                    )}
                </div>
            )}
        </div>
    );
}

interface Props extends Omit<MenuProps, "selected" | "isKnown"> {
    build: KnownBuild;
    callers: Loadable<Callers>;
    onFindCallers: () => void;
    environment: string;
    /** As it stands in the list. */
    selected: Target | null;
    /** With what the user has described for it. */
    tried: Target | null;
    keep: boolean;
    /** What can be said about when it runs, opened below the bar. */
    trigger: ReactNode;
    /** Whether the user still has to say something there. */
    isTriggerOpen: boolean;
    /** The buttons at the end. */
    children: ReactNode;
}

export function PluginBar({ build, callers, onFindCallers, environment, selected, tried, keep, trigger, isTriggerOpen, children, ...menu }: Props) {
    const m = useMessages();
    const [isOpened, setOpened] = useState(false);
    const isOpen = isOpened || isTriggerOpen;
    const isKnown = callers.status === "ready";
    const step = tried?.step;
    const isOther = selected !== null && !selected.api && !selected.step;
    const when = step
        ? step.table === null && isOther
            ? m.trigger.title
            : `${m.trigger.runsOn} ${m.step.on(step.message, step.table)}, ${m.step.when[step.stage]}`
        : m.trigger.own;
    return (
        <section className="panel bar" aria-label={m.list.bar}>
            <div className="line wrap">
                {selected && <ClassMenu {...menu} selected={selected} isKnown={isKnown} />}
                {selected?.api ? (
                    <span className="space">{m.form.fromApi(selected.api.name)}</span>
                ) : (
                    selected && (
                        <button type="button" className="button large when" aria-expanded={isOpen} onClick={() => setOpened(!isOpen)}>
                            <span className="name">{when}</span>
                            <Icon name={isOther ? "edit" : "info"} />
                        </button>
                    )
                )}
                {isOther && isKnown && <span className="hint">{m.list.notRegistered(environment)}</span>}
                {!selected?.api && <span className="space" />}
                {tried && (
                    <span className={keep ? "safe warn" : "safe"}>
                        <Icon name={keep ? "save" : "undo"} />
                        {keep ? m.result.keeps : m.step.nothingStays}
                    </span>
                )}
                {children}
            </div>
            {isOpen && !selected?.api && trigger}
            {build.missing.length > 0 && <p className="notice">{m.list.missing(build.missing.join(", "))}</p>}
            {!menu.targets.length && <p className="notice">{m.list.noClasses}</p>}
            <LoadState of={callers} onRetry={onFindCallers} />
        </section>
    );
}
