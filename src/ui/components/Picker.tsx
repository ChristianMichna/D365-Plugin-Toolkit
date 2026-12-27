/** A field whose value is picked from a list that opens below it, with a search. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMessages } from "../i18n";
import { Icon } from "./Icon";

interface Props {
    label: string;
    /** The name of what is picked. Null when there is nothing yet. */
    picked: string | null;
    /** What stands there instead. */
    invitation: string;
    describedBy: string;
    isDisabled?: boolean;
    /** Without it, what is picked can only be replaced. */
    onClear?: () => void;
    children: (close: () => void) => ReactNode;
}

export function Picker({ label, picked, invitation, describedBy, isDisabled, onClear, children }: Props) {
    const m = useMessages();
    const [isOpen, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    const wasOpen = useRef(false);
    useEffect(() => {
        // The list takes the focus with it when it goes.
        if (wasOpen.current && !isOpen) opener.current?.focus();
        wasOpen.current = isOpen;
    }, [isOpen]);
    return (
        <div className="stack tight">
            <div className="line">
                <button
                    ref={opener}
                    type="button"
                    className="field record"
                    aria-label={`${label}: ${picked ?? invitation}`}
                    aria-describedby={describedBy}
                    aria-expanded={isOpen}
                    disabled={isDisabled}
                    onClick={() => setOpen(!isOpen)}
                >
                    <span className={picked === null ? "row-text hint" : "row-text"}>{picked ?? invitation}</span>
                    <Icon name="search" />
                </button>
                {picked !== null && onClear && (
                    <button type="button" className="button square" aria-label={`${label}: ${m.records.clear}`} onClick={onClear}>
                        <Icon name="close" />
                    </button>
                )}
            </div>
            {isOpen && children(() => setOpen(false))}
        </div>
    );
}

interface SearchProps {
    label: string;
    placeholder: string;
    text: string;
    onText: (text: string) => void;
    onClose: () => void;
    children: ReactNode;
}

export function SearchBox({ label, placeholder, text, onText, onClose, children }: SearchProps) {
    return (
        <div
            className="search"
            onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                event.preventDefault();
                onClose();
            }}
        >
            <input
                type="search"
                className="field"
                aria-label={`${label}: ${placeholder}`}
                placeholder={placeholder}
                autoFocus
                value={text}
                onChange={(event) => onText(event.target.value)}
                // It would start the run, with what was picked before.
                onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            />
            {children}
        </div>
    );
}

export const Choice = ({ name, detail, onPick }: { name: string; detail: string; onPick: () => void }) => (
    <button type="button" className="row" onClick={onPick}>
        <span className="row-text">
            <span>{name}</span>
            <span className="technical">{detail}</span>
        </span>
    </button>
);
