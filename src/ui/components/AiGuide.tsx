/** What an AI can do with the tool, what to ask it, and how to connect one. */
import { useEffect, useRef, useState } from "react";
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
    /** The connection an AI should use, null when the window has none for it. */
    connection: string | null;
    copyText: (text: string) => Promise<void>;
}

export function AiGuide(props: Props) {
    const { aiGuide: m } = useMessages();
    const [isOpen, setOpen] = useState(false);
    return (
        <>
            <button type="button" className="tile" onClick={() => setOpen(true)}>
                <Icon name="bot" size={18} />
                {m.open}
            </button>
            {isOpen && <AiGuideDialog {...props} onClose={() => setOpen(false)} />}
        </>
    );
}

function AiGuideDialog({ connection, copyText, onClose }: Props & { onClose: () => void }) {
    const { aiGuide: m } = useMessages();
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        if (!dialog.current?.open) dialog.current?.showModal();
    }, []);

    const [copied, setCopied] = useState<{ text: string; isDone: boolean } | null>(null);
    useEffect(() => {
        if (!copied?.isDone) return;
        const timer = setTimeout(() => setCopied(null), COPIED_NOTE_MS);
        return () => clearTimeout(timer);
    }, [copied]);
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
    const isCopied = (text: string) => copied?.isDone === true && copied.text === text;
    const note = () => {
        if (!copied) return null;
        if (!copied.isDone) return m.copyFailed;
        return copied.text === CLAUDE_CODE_COMMAND ? m.commandCopied : m.copied;
    };

    return (
        <dialog ref={dialog} className="ai-guide" aria-labelledby="ai-title" onClose={onClose}>
            <div className="ai-head">
                <h1 id="ai-title">{m.title}</h1>
                <p role="status" className={copied?.isDone === false ? "ai-failed" : undefined}>
                    {note()}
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
                                {m.actions[action].ask.map((question) => (
                                    <CopyButton key={question} text={question} isCopied={isCopied(question)} onCopy={copy} />
                                ))}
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
                        <CopyButton isCommand text={CLAUDE_CODE_COMMAND} isCopied={isCopied(CLAUDE_CODE_COMMAND)} onCopy={copy} />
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
        </dialog>
    );
}

interface CopyButtonProps {
    text: string;
    isCommand?: boolean;
    isCopied: boolean;
    onCopy: (text: string, shown: HTMLElement) => Promise<void>;
}

const CopyButton = ({ text, isCommand, isCopied, onCopy }: CopyButtonProps) => (
    <button
        type="button"
        className={isCommand ? "ai-copy ai-command" : "ai-copy"}
        title={useMessages().aiGuide.copy}
        onClick={({ currentTarget }) => void onCopy(text, currentTarget)}
    >
        <span>{text}</span>
        <Icon name={isCopied ? "check" : "copy"} size={16} />
    </button>
);
