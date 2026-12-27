/**
 * Real calls of a step. Dataverse records them for its own profiler of plug-ins, with everything the plug-in gets, once the step is marked for it
 * and the trace log of the environment is on. Both are only on while the user waits for a call.
 */
import { ProblemError } from "./errors";
import type { DataverseActions, DataverseClient, LocalStore } from "./ports";
import { collectionUrl, getRows } from "./webApi";

export interface RealCall {
    /** Of its row in the trace log. */
    id: string;
    at: number;
    message: string;
    table: string | null;
    /** What the registered plug-in has ended with. Null when it went well. */
    error: string | null;
    /** The context of the plug-in as Dataverse writes it down. Only the helper can read it. */
    recorded: string;
}

/** What to put back. */
interface Note {
    /** Of the wait it belongs to. */
    id: string;
    step: string;
    /** Somebody else may have marked it, for Microsoft's profiler. */
    isMarked: boolean;
    organization: string;
    setting: number;
}

interface Host {
    client: DataverseClient;
    actions: DataverseActions;
    localStore: LocalStore;
}

/** Of `plugintracelogsetting`: every call is logged, not only a failed one. */
const ALL = 2;
/** More than one click sets off. */
const MOST_CALLS = 20;

const keyOf = (address: string) => `capture|${address.toLowerCase().replace(/\/+$/, "")}`;

async function loadSetting(client: DataverseClient) {
    const url = collectionUrl("organizations", { select: ["organizationid", "plugintracelogsetting"] });
    const [row] = await getRows<{ organizationid: string; plugintracelogsetting: number }>(client, url);
    if (!row) throw new ProblemError("incomplete", "The answer of Dataverse has no organization.");
    return row;
}

const loadNote = async ({ localStore }: Pick<Host, "localStore">, address: string) => (await localStore.get(keyOf(address))) as Note | null;

/** Whether a wait still goes on. Another window can have ended it. */
export const isCapturing = async (host: Pick<Host, "localStore">, address: string, id: string): Promise<boolean> => (await loadNote(host, address))?.id === id;

/** From now on Dataverse records the calls of the step. */
export async function startCapture({ client, actions, localStore }: Host, address: string, step: string, id: string): Promise<void> {
    await endCapture({ client, actions, localStore }, address);
    const url = collectionUrl("sdkmessageprocessingsteps", { select: ["ismanaged", "enablepluginprofiler"], filter: `sdkmessageprocessingstepid eq ${step}` });
    const [row] = await getRows<{ ismanaged: boolean; enablepluginprofiler: boolean }>(client, url);
    if (!row) throw new ProblemError("noStep", step);
    // A change of a managed step would stay as a layer above its solution.
    if (row.ismanaged) throw new ProblemError("managed", step);
    const { organizationid: organization, plugintracelogsetting: setting } = await loadSetting(client);
    // First the note, because the window can close at any time.
    await localStore.set(keyOf(address), { id, step, isMarked: row.enablepluginprofiler, organization, setting } satisfies Note);
    if (!row.enablepluginprofiler) await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: true });
    if (setting !== ALL) await actions.update("organization", organization, { plugintracelogsetting: ALL });
}

/**
 * Puts back what `startCapture` has changed.
 * @param id Only of this wait. Otherwise of any, because its window may be closed by now.
 */
export async function endCapture({ client, actions, localStore }: Host, address: string, id?: string): Promise<void> {
    const before = await loadNote({ localStore }, address);
    if (!before || (id && before.id !== id)) return;
    // Whoever has changed the setting in between has the last word.
    if (before.setting !== ALL && (await loadSetting(client)).plugintracelogsetting === ALL)
        await actions.update("organization", before.organization, { plugintracelogsetting: before.setting });
    const url = collectionUrl("sdkmessageprocessingsteps", { select: ["enablepluginprofiler"], filter: `sdkmessageprocessingstepid eq ${before.step}` });
    // The user may have deleted the step meanwhile.
    for (const { enablepluginprofiler } of await getRows<{ enablepluginprofiler: boolean }>(client, url))
        if (enablepluginprofiler && !before.isMarked) await actions.update("sdkmessageprocessingstep", before.step, { enablepluginprofiler: false });
    await localStore.set(keyOf(address), null);
}

interface LogRow {
    plugintracelogid: string;
    performanceexecutionstarttime: string;
    messagename: string;
    primaryentity: string | null;
    exceptiondetails: string | null;
    profile: string;
}

/** "System.ServiceModel.FaultException`1[…]: No revenue.\nat …" */
const errorOf = (details: string | null): string | null =>
    details ? (/^[\w.`]+(?:\[.*?\])?: (.*)/.exec(details)?.[1] ?? details.split("\n")[0] ?? details) : null;

/** Others are logged without being recorded. */
const recordedOf = (step: string) => ({ filter: `pluginstepid eq ${step} and profile ne null`, order: "createdon desc", top: MOST_CALLS });

/** Of the same calls as `loadRealCalls`. A recording can be large, so nobody asks for all of them again and again. */
export const loadRealCallIds = async (client: DataverseClient, step: string): Promise<string[]> =>
    (await getRows<LogRow>(client, collectionUrl("plugintracelogs", { select: ["plugintracelogid"], ...recordedOf(step) }))).map((row) => row.plugintracelogid);

/** The newest calls of the step in the log, which Dataverse clears after a day. A row can take half a minute to get there. */
export async function loadRealCalls(client: DataverseClient, step: string): Promise<RealCall[]> {
    const url = collectionUrl("plugintracelogs", {
        select: ["plugintracelogid", "performanceexecutionstarttime", "messagename", "primaryentity", "exceptiondetails", "profile"],
        ...recordedOf(step),
    });
    return (await getRows<LogRow>(client, url))
        .map(({ plugintracelogid, performanceexecutionstarttime, messagename, primaryentity, exceptiondetails, profile }) => ({
            id: plugintracelogid,
            at: Date.parse(performanceexecutionstarttime),
            message: messagename,
            table: primaryentity && primaryentity !== "none" ? primaryentity : null,
            error: errorOf(exceptiondetails),
            recorded: profile,
        }))
        .sort((a, b) => b.at - a.at);
}
