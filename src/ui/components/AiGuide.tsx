/** What an AI can do with the tool: one line for each action it can call, and more for those who open it. */
import { useEffect, useRef, useState } from "react";
import type { CopyText } from "../../core/ports";
import { useMessages, type Messages } from "../i18n";
import { Icon } from "./Icon";

type Action = keyof Messages["aiGuide"]["actions"];
type Effect = keyof Messages["aiGuide"]["effects"];

/** The actions of pptb.config.json in the order a user gets to know them, and whether each changes something. */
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

/** What PPTB calls this tool in front of an AI. It offers one MCP tool for each tool, so the AI names an action with every call. */
const TOOL_NAME = "d365-plugin-toolkit";

const COPIED_NOTE_MS = 4000;

interface Props {
    copyText: CopyText;
}

export function AiGuide({ copyText }: Props) {
    const { aiGuide: m } = useMessages();
    const [isOpen, setOpen] = useState(false);
    return (
        <>
            <button type="button" className="tile quiet" onClick={() => setOpen(true)}>
                <Icon name="bot" size={18} />
                {m.open}
            </button>
            {isOpen && <AiGuideDialog copyText={copyText} onClose={() => setOpen(false)} />}
        </>
    );
}

function AiGuideDialog({ copyText, onClose }: Props & { onClose: () => void }) {
    const { aiGuide: m } = useMessages();
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        if (!dialog.current?.open) dialog.current?.showModal();
    }, []);

    return (
        <dialog ref={dialog} className="ai-guide" aria-labelledby="ai-title" onClose={onClose}>
            <div className="ai-head">
                <h1 id="ai-title">{m.open}</h1>
                <button type="button" className="button" onClick={() => dialog.current?.close()}>
                    {m.close}
                </button>
            </div>
            <p>
                {m.intro} <code>{TOOL_NAME}</code>
            </p>
            {/* Opening one closes the others. */}
            {ACTIONS.map(([action, effect]) => {
                const { short, text, ask } = m.actions[action];
                return (
                    <details key={action} name="ai-guide">
                        <summary>
                            <code>{action}</code>
                            <span className="ai-short">{short}</span>
                            <span className="ai-effect" data-effect={effect}>
                                {m.effects[effect]}
                            </span>
                            <Icon name="right" size={14} />
                        </summary>
                        <p>{text}</p>
                        <h2>{m.examples}</h2>
                        {ask.map((question) => (
                            <CopyButton key={question} text={question} done={m.copied} copyText={copyText} />
                        ))}
                    </details>
                );
            })}
            <details name="ai-guide" className="ai-connect">
                <summary>
                    <span className="ai-short">{m.connect}</span>
                    <Icon name="right" size={14} />
                </summary>
                <ol>
                    {m.steps.map((step) => (
                        <li key={step}>{step}</li>
                    ))}
                </ol>
                <p>{m.claudeCode}</p>
                <CopyButton isCommand text={CLAUDE_CODE_COMMAND} done={m.commandCopied} copyText={copyText} />
                <p>{m.privacy}</p>
            </details>
        </dialog>
    );
}

interface CopyButtonProps extends Props {
    text: string;
    isCommand?: boolean;
    /** What the user does next, once it is copied. */
    done: string;
}

function CopyButton({ text, isCommand, done, copyText }: CopyButtonProps) {
    const { aiGuide: m } = useMessages();
    const [result, setResult] = useState<"copied" | "failed" | null>(null);
    useEffect(() => {
        if (result !== "copied") return;
        const timer = setTimeout(() => setResult(null), COPIED_NOTE_MS);
        return () => clearTimeout(timer);
    }, [result]);
    const copy = async (shown: HTMLElement) => {
        try {
            await copyText(text);
            setResult("copied");
        } catch {
            // Then the user copies it themselves.
            getSelection()?.selectAllChildren(shown);
            setResult("failed");
        }
    };
    return (
        <div className="ai-copy">
            <button type="button" className={isCommand ? "ai-command" : undefined} title={m.copy} onClick={({ currentTarget }) => void copy(currentTarget)}>
                <span>{text}</span>
                <Icon name={result === "copied" ? "check" : "copy"} size={16} />
            </button>
            <p role="status" data-result={result}>
                {result === "copied" && done}
                {result === "failed" && m.copyFailed}
            </p>
        </div>
    );
}
