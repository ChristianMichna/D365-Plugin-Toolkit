/** What an AI can do with the tool, what to ask it, and how to connect one. */
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";

type Action = keyof Messages["aiGuide"]["actions"];
type Effect = keyof Messages["aiGuide"]["effects"];

/** The actions of pptb.config.json in the order a user gets to know them, and what each does to the environment. */
const ACTIONS: [Action, Effect][] = [
    ["list", "reads"],
    ["check", "reads"],
    ["run", "undone"],
    ["recording", "reads"],
    ["compare", "reads"],
    ["test", "undone"],
];

/** Claude Code has no button in PPTB. The tool never sees the token, so the user puts it in. */
const CLAUDE_CODE_COMMAND = 'claude mcp add --transport http --scope user pptb http://127.0.0.1:7339/mcp --header "X-MCP-Auth-Token: TOKEN"';

/** What PPTB calls this tool in front of an AI. */
const TOOL_NAME = "d365-plugin-toolkit";

const COPIED_NOTE_MS = 4000;

interface Props {
    /** The connection of the window, null without one. */
    connection: string | null;
    copyText: (text: string) => Promise<void>;
}

export function AiGuide({ connection, copyText }: Props) {
    const { aiGuide: m } = useMessages();
    const dialog = useRef<HTMLDialogElement>(null);
    const [isOpen, setOpen] = useState(false);
    const [copied, setCopied] = useState<{ text: string; isDone: boolean } | null>(null);
    useEffect(() => {
        if (!copied?.isDone) return;
        const timer = setTimeout(() => setCopied(null), COPIED_NOTE_MS);
        return () => clearTimeout(timer);
    }, [copied]);

    const open = () => {
        flushSync(() => setOpen(true));
        dialog.current?.showModal();
    };
    const copy = async (text: string, shown: HTMLElement) => {
        try {
            await copyText(text);
            setCopied({ text, isDone: true });
        } catch {
            // Then the user copies it themselves.
            getSelection()?.selectAllChildren(shown);
            setCopied({ text, isDone: false });
        }
    };
    const copyable = (text: string, className = "") => (
        <button key={text} type="button" className={`ai-copy ${className}`} title={m.copy} onClick={({ currentTarget }) => void copy(text, currentTarget)}>
            <span>{text}</span>
            <Icon name={copied?.text === text && copied.isDone ? "check" : "copy"} size={16} />
        </button>
    );

    return (
        <>
            <button type="button" className="tile" onClick={open}>
                <Icon name="bot" size={18} />
                {m.open}
            </button>
            <dialog ref={dialog} className="ai-guide" aria-labelledby="ai-title" onClose={() => setOpen(false)}>
                {isOpen && (
                    <>
                        <div className="ai-head">
                            <h1 id="ai-title">{m.title}</h1>
                            <p role="status" className={copied?.isDone === false ? "ai-failed" : undefined}>
                                {copied && (copied.isDone ? m.copied : m.copyFailed)}
                            </p>
                            <button type="button" className="button" onClick={() => dialog.current?.close()}>
                                {m.close}
                            </button>
                        </div>
                        <div className="ai-columns">
                            <section aria-labelledby="ai-abilities">
                                <h2 id="ai-abilities">{m.abilities}</h2>
                                <p className="ai-hint">{m.abilitiesHint}</p>
                                <ul className="ai-actions">
                                    {ACTIONS.map(([action, effect]) => (
                                        <li key={action}>
                                            <h3>
                                                {m.actions[action].title}
                                                <span className="ai-effect" data-effect={effect}>
                                                    {m.effects[effect]}
                                                </span>
                                            </h3>
                                            <p>{m.actions[action].text}</p>
                                            {m.actions[action].ask.map((question) => copyable(question))}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                            <div className="ai-side">
                                <section aria-labelledby="ai-connect">
                                    <h2 id="ai-connect">{m.connect}</h2>
                                    <ol>
                                        {m.steps(connection).map((step) => (
                                            <li key={step}>{step}</li>
                                        ))}
                                    </ol>
                                    <p>{m.claudeCode}</p>
                                    {copyable(CLAUDE_CODE_COMMAND, "ai-command")}
                                </section>
                                <section aria-labelledby="ai-know">
                                    <h2 id="ai-know">{m.goodToKnow}</h2>
                                    <ul>
                                        {m.notes.map((note) => (
                                            <li key={note}>{note}</li>
                                        ))}
                                        <li>
                                            {m.toolName} <code>{TOOL_NAME}</code>
                                        </li>
                                    </ul>
                                </section>
                            </div>
                        </div>
                    </>
                )}
            </dialog>
        </>
    );
}
