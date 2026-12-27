import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./ui/theme/graphit.css";
import "./ui/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { demoWorld } from "./adapters/fake/demoWorld";
import { createFakeHost } from "./adapters/fake/fakeHost";
import {
    createPptbCopyText,
    createPptbDataverseActions,
    createPptbDataverseClient,
    createPptbLocalStart,
    createPptbLocalStore,
    createPptbOpenPage,
    createPptbProjectFiles,
    hasPptbHost,
    onPptbConnectionChange,
    pptbEnvironment,
} from "./adapters/pptb/pptbHost";
import type { WorkspaceHost } from "./app/workspaceStore";
import { App, LANGUAGE } from "./ui/App";
import { isLocale } from "./ui/i18n";

const createPptbHost = (): WorkspaceHost => ({
    client: createPptbDataverseClient(window.dataverseAPI),
    actions: createPptbDataverseActions(window.dataverseAPI),
    files: createPptbProjectFiles(window.toolboxAPI.fileSystem),
    localStore: createPptbLocalStore(window.toolboxAPI.settings),
    startLocal: createPptbLocalStart(window.toolboxAPI.workers),
    copyText: createPptbCopyText(window.toolboxAPI.utils),
    openPage: createPptbOpenPage(window.toolboxAPI.utils),
    loadEnvironment: () => pptbEnvironment(window.toolboxAPI.connections),
    onConnectionChange: onPptbConnectionChange(window.toolboxAPI.events),
});

/** Outside PPTB (`npm run dev`) the window works on a small demo. The build holds none of it. */
const createHost = (): WorkspaceHost =>
    import.meta.env.PROD || hasPptbHost()
        ? createPptbHost()
        : createFakeHost(Object.assign(demoWorld(), { isCorrected: true, delayMs: 250, clicksAfterMs: 5000, logsAfterMs: 8000 }));

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing in index.html");

if (import.meta.env.PROD && !hasPptbHost()) {
    root.textContent = "D365 Plugin Toolkit runs inside the Power Platform ToolBox.";
} else {
    const host = createHost();
    void host.localStore
        .get(LANGUAGE)
        .catch(() => null)
        .then((saved) => {
            createRoot(root).render(
                <StrictMode>
                    <App host={host} locale={isLocale(saved) ? saved : "en"} />
                </StrictMode>,
            );
        });
}
