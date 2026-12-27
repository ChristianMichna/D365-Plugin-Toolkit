import type { ReactNode } from "react";
import type { Environment } from "../../core/ports";
import type { KnownBuild } from "../../core/build";
import { CATALOGS, isLocale, useMessages, type Locale } from "../i18n";
import { fileName } from "../file";
import { Icon } from "./Icon";

interface Props {
    environment: Environment | null;
    build: KnownBuild | null;
    locale: Locale;
    onLocale: (locale: Locale) => void;
    onChangeProject: () => void;
    /** What the user will most likely do next. */
    children?: ReactNode;
}

export function Header({ environment, build, locale, onLocale, onChangeProject, children }: Props) {
    const m = useMessages();
    return (
        <header>
            <div className="tile brand">
                <Icon name="code" size={18} />
                Plugin Toolkit
            </div>
            {build && (
                <button type="button" className="tile" title={m.header.setup} onClick={onChangeProject}>
                    <span className="name">{fileName(build.dll)}</span> <span className="secondary">{m.header.built(m.time(build.builtAt))}</span>
                    <Icon name="folder" />
                </button>
            )}
            <span className="space" />
            {environment && (
                // Where people look for the way to take the helper out again. Without a build they are there already.
                <button type="button" className="tile environment" title={m.header.setup} disabled={!build} onClick={onChangeProject}>
                    <span className="pill">{environment.stage}</span> <span className="name">{environment.name}</span>
                </button>
            )}
            <select
                className="tile quiet"
                aria-label={m.language}
                value={locale}
                onChange={({ target }) => {
                    if (isLocale(target.value)) onLocale(target.value);
                }}
            >
                {Object.entries(CATALOGS).map(([key, { name }]) => (
                    <option key={key} value={key}>
                        {name}
                    </option>
                ))}
            </select>
            {children}
        </header>
    );
}
