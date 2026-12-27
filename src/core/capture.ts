/**
 * Real calls of a step. Dataverse records them for its own profiler of plug-ins, with everything the plug-in gets, once the step is marked for it
 * and the trace log of the environment is on. Both are only on while the user waits for a call.
 */
import { ProblemError } from "./errors";
import { API } from "./helper";
import type { DataverseActions, DataverseClient, LocalStore } from "./ports";
import { collectionUrl, getRows } from "./webApi";

export interface RealCall {
    /** Of its row in the trace log. */
    id: string;
    at: number;
    message: string;
    table: string | null;
    /** What everything that one click has set off has in common. */
    save: string;
    /** 1 for what the click itself has set off, more for what other plug-ins have. */
    depth: number;
    /** What the registered plug-in has ended with. Null when it went well. */
    error: string | null;
    /** The context of the plug-in as Dataverse writes it down. Only the helper can read it. */
    recorded: string;
}

/** What to put back. */
interface Note {
    /** Of the wait it belongs to. Null when another window has ended that before the recording was on. */
    id: string | null;
    at: number;
    /** Whether every change has got its answer, so that nothing of them can arrive later. */
    isSettled: boolean;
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
/** Dataverse ends a call after two minutes, and the tool makes two. */
const LONGEST_CHANGE_MS = 5 * 60_000;
/** More than one click sets off. */
const MOST_CALLS = 50;

const keyOf = (address: string) => `capture|${address.toLowerCase().replace(/\/+$/, "")}`;

async function loadSetting(client: DataverseClient) {
    const url = collectionUrl("organizations", { select: ["organizationid", "plugintracelogsetting"] });
    const [row] = await getRows<{ organizationid: string; plugintracelogsetting: number }>(client, url);
    if (!row) throw new ProblemError("incomplete", "The answer of Dataverse has no organization.");
    return row;
}

/** Undefined when it is gone. */
async function loadStep(client: DataverseClient, id: string) {
    const url = collectionUrl("sdkmessageprocessingsteps", { select: ["ismanaged", "enablepluginprofiler"], filter: `sdkmessageprocessingstepid eq ${id}` });
    return (await getRows<{ ismanaged: boolean; enablepluginprofiler: boolean }>(client, url))[0];
}

const loadNote = async ({ localStore }: Host, address: string) => (await localStore.get(keyOf(address))) as Note | null;

/** Whoever has changed the setting in between has the last word, and the user may have deleted the step. */
async function putBack({ client, actions }: Host, { step, isMarked, organization, setting }: Note): Promise<void> {
    if (setting !== ALL && (await loadSetting(client)).plugintracelogsetting === ALL)
        await actions.update("organization", organization, { plugintracelogsetting: setting });
    const now = await loadStep(client, step);
    if (now?.enablepluginprofiler && !isMarked) await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: false });
}

/** Rejects when somebody has ended the wait: another window of the tool, or whoever has changed the settings of the environment or the step. */
export async function checkCapture(host: Host, address: string, id: string): Promise<void> {
    const note = await loadNote(host, address);
    if (note?.id !== id) throw new ProblemError("endedElsewhere", "Another window has put the settings back.");
    const [{ plugintracelogsetting }, step] = await Promise.all([loadSetting(host.client), loadStep(host.client, note.step)]);
    if (plugintracelogsetting !== ALL) throw new ProblemError("endedElsewhere", "The plug-in trace log is not on any more.");
    if (!step) throw new ProblemError("noStep", note.step);
    if (!step.enablepluginprofiler) throw new ProblemError("endedElsewhere", "The calls of the step are not recorded any more.");
}

/** From now on Dataverse records the calls of the step. */
export async function startCapture(host: Host, address: string, step: string, id: string): Promise<void> {
    const { client, actions, localStore } = host;
    await endCapture(host, address);
    const row = await loadStep(client, step);
    if (!row) throw new ProblemError("noStep", step);
    // A change of a managed step would stay as a layer above its solution.
    if (row.ismanaged) throw new ProblemError("managed", step);
    const { organizationid: organization, plugintracelogsetting: setting } = await loadSetting(client);
    const note: Note = { id, at: Date.now(), isSettled: false, step, isMarked: row.enablepluginprofiler, organization, setting };
    // First the note, because the window can close at any time.
    await localStore.set(keyOf(address), note);
    try {
        if (!note.isMarked) await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: true });
        if (setting !== ALL) await actions.update("organization", organization, { plugintracelogsetting: ALL });
    } finally {
        // A window that has ended the wait meanwhile did not see all of the changes.
        const now = await loadNote(host, address);
        if (now?.id === id) await localStore.set(keyOf(address), { ...note, isSettled: true });
        else {
            await putBack(host, note);
            if (now?.id === null) await localStore.set(keyOf(address), null);
        }
    }
    await checkCapture(host, address, id);
}

/**
 * Puts back what `startCapture` has changed.
 * @param id Only of this wait. Otherwise of any, because its window may be closed by now.
 * @returns Whether nothing is left to put back.
 */
export async function endCapture(host: Host, address: string, id?: string): Promise<boolean> {
    const note = await loadNote(host, address);
    if (!note) return true;
    if (id && note.id !== id) return false;
    // The changes of another window can still be on their way, and the note is all that tells of them.
    const isUnsettled = !id && !note.isSettled && Date.now() - note.at < LONGEST_CHANGE_MS;
    if (isUnsettled) await host.localStore.set(keyOf(address), { ...note, id: null });
    await putBack(host, note);
    if (isUnsettled) throw new ProblemError("unsettled", "Another window has begun to change the settings.");
    const now = await loadNote(host, address);
    if (now?.id === note.id) await host.localStore.set(keyOf(address), null);
    return !now || now.id === note.id;
}

interface LogRow {
    plugintracelogid: string;
    performanceexecutionstarttime: string;
    messagename: string;
    primaryentity: string | null;
    correlationid: string;
    depth: number;
    exceptiondetails: string | null;
    profile: string;
}

/** "System.ServiceModel.FaultException`1[…]: No revenue.\nat …" */
const errorOf = (details: string | null): string | null =>
    details ? (/^[\w.`]+(?:\[.*?\])?: (.*)/.exec(details)?.[1] ?? details.split("\n")[0] ?? details) : null;

/** Others are logged without being recorded. */
const recordedOf = (step: string) => ({ filter: `pluginstepid eq ${step} and profile ne null`, order: "createdon desc", top: MOST_CALLS });

/** Of the same calls as `loadRealCalls`, and of those of trials. A recording can be large, so nobody asks for all of them again and again. */
export const loadRealCallIds = async (client: DataverseClient, step: string): Promise<string[]> =>
    (await getRows<Pick<LogRow, "plugintracelogid">>(client, collectionUrl("plugintracelogs", { select: ["plugintracelogid"], ...recordedOf(step) }))).map(
        (row) => row.plugintracelogid,
    );

/** A trial can set the step off as well, and Dataverse logs that although it takes the trial back. The recording names the calls it stands within. */
const isOfTrial = ({ profile }: LogRow) => atob(profile).includes(API);

/** The newest calls of the step in the log, which Dataverse clears after a day, without those of trials. A row can take half a minute to get there. */
export async function loadRealCalls(client: DataverseClient, step: string): Promise<RealCall[]> {
    const url = collectionUrl("plugintracelogs", {
        select: ["plugintracelogid", "performanceexecutionstarttime", "messagename", "primaryentity", "correlationid", "depth", "exceptiondetails", "profile"],
        ...recordedOf(step),
    });
    return (await getRows<LogRow>(client, url))
        .filter((row) => !isOfTrial(row))
        .map((row) => ({
            id: row.plugintracelogid,
            at: Date.parse(row.performanceexecutionstarttime),
            message: row.messagename,
            table: row.primaryentity && row.primaryentity !== "none" ? row.primaryentity : null,
            save: row.correlationid,
            depth: row.depth,
            error: errorOf(row.exceptiondetails),
            recorded: row.profile,
        }))
        .sort((a, b) => b.at - a.at);
}
