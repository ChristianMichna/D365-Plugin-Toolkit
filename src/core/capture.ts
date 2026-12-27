/**
 * Real calls of a step. Dataverse records them for its own profiler of plug-ins, with everything the plug-in gets, once the step is marked for it
 * and the trace log of the environment is on. Because that takes a while, a step of the helper listens along. All of it is only there while the user
 * waits for a call.
 */
import { ProblemError } from "./errors";
import { API, askHelper } from "./helper";
import { endListening, isNoteOf } from "./listening";
import type { DataverseActions, DataverseClient, LocalStore } from "./ports";
import { readCall } from "./recordedCall";
import { collectionUrl, getRows } from "./webApi";

export interface RealCall {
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
    /** Whether it comes out of the log, which has the last word. */
    isLogged: boolean;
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
    /** The step of the helper that listens. Earlier versions of the tool had none. */
    listener?: string;
}

interface Host {
    client: DataverseClient;
    actions: DataverseActions;
    localStore: LocalStore;
}

/** Of `plugintracelogsetting`: every call is logged, not only a failed one. */
const ALL = 2;
/** Dataverse ends a call after two minutes, and the tool makes three. */
const LONGEST_CHANGE_MS = 7 * 60_000;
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
async function putBack({ client, actions }: Host, { step, isMarked, organization, setting, listener }: Note): Promise<void> {
    if (setting !== ALL && (await loadSetting(client)).plugintracelogsetting === ALL)
        await actions.update("organization", organization, { plugintracelogsetting: setting });
    const now = await loadStep(client, step);
    if (now?.enablepluginprofiler && !isMarked) await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: false });
    // Last, because nothing that goes wrong with a note may leave the settings of the whole environment on.
    if (listener) await endListening(client, actions, listener);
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

/**
 * From now on the calls of the step are recorded.
 * @param id Of this wait, and of the step that listens.
 * @returns Whether the helper listens along. Some environments refuse its notes, and only have the log.
 */
export async function startCapture(host: Host, address: string, step: string, id: string): Promise<boolean> {
    const { client, actions, localStore } = host;
    await endCapture(host, address);
    const row = await loadStep(client, step);
    if (!row) throw new ProblemError("noStep", step);
    // A change of a managed step would stay as a layer above its solution.
    if (row.ismanaged) throw new ProblemError("managed", step);
    const { organizationid: organization, plugintracelogsetting: setting } = await loadSetting(client);
    const note: Note = { id, at: Date.now(), isSettled: false, step, isMarked: row.enablepluginprofiler, organization, setting, listener: id };
    // First the note, because the window can close at any time.
    await localStore.set(keyOf(address), note);
    let isListening: boolean;
    try {
        if (!note.isMarked) await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: true });
        if (setting !== ALL) await actions.update("organization", organization, { plugintracelogsetting: ALL });
        isListening = await askHelper(actions, { do: "listen", step: { id: step }, listener: id }).then(
            () => true,
            () => false,
        );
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
    return isListening;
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

/** "System.ServiceModel.FaultException`1[…]: No revenue.\nat …" */
const errorOf = (details: string | null): string | null =>
    details ? (/^[\w.`]+(?:\[.*?\])?: (.*)/.exec(details)?.[1] ?? details.split("\n")[0] ?? details) : null;

type Row = Record<string, string | null>;

/** Where calls are written down. */
interface Source {
    isLog: boolean;
    set: string;
    key: string;
    filter: string;
    recorded: string;
    others: string[];
    factsOf: (row: Row) => { at: string; error: string | null };
}

/** What Dataverse logs of the step. It takes up to half a minute, but has the refused calls as well. Others are logged without being recorded. */
const inLog = (step: string): Source => ({
    isLog: true,
    set: "plugintracelogs",
    key: "plugintracelogid",
    filter: `pluginstepid eq ${step} and profile ne null`,
    recorded: "profile",
    others: ["performanceexecutionstarttime", "exceptiondetails"],
    factsOf: (row) => ({ at: row.performanceexecutionstarttime ?? "", error: errorOf(row.exceptiondetails ?? null) }),
});

/** The notes of the helper are there at once, but not of a refused call: Dataverse takes them back together. */
const inNotes = (listener: string): Source => ({
    isLog: false,
    set: "annotations",
    key: "annotationid",
    filter: isNoteOf(listener),
    recorded: "documentbody",
    others: ["createdon"],
    factsOf: (row) => ({ at: row.createdon ?? "", error: null }),
});

/** A recording can be large, so nobody asks for one twice. */
async function loadNew(client: DataverseClient, { set, key, filter, recorded, others }: Source, known: ReadonlySet<string>): Promise<Row[]> {
    const ids = await getRows<Row>(client, collectionUrl(set, { select: [key], filter, order: "createdon desc", top: MOST_CALLS }));
    const added = ids.flatMap(({ [key]: id }) => (id && !known.has(id) ? [`${key} eq ${id}`] : []));
    return added.length ? getRows<Row>(client, collectionUrl(set, { select: [key, recorded, ...others], filter: added.join(" or ") })) : [];
}

/** A trial can set the step off as well, and Dataverse logs that although it takes the trial back. The recording names the calls it stands within. */
const isOfTrial = (recorded: string) => atob(recorded).includes(API);

/** A note only knows the second, and a call comes before those it has set off. */
export const newestFirst = (calls: RealCall[]): RealCall[] => calls.toSorted((a, b) => b.at - a.at || b.depth - a.depth);

/**
 * The newest calls of the step, without those of trials.
 * @param listener The id `startCapture` was given, while the tool waits.
 * @param known Rows that are not needed any more, from the answers before.
 */
export async function loadRealCalls(
    client: DataverseClient,
    step: string,
    listener: string | null = null,
    known: ReadonlySet<string> = new Set(),
): Promise<{ rows: string[]; calls: RealCall[] }> {
    const sources = [...(listener ? [inNotes(listener)] : []), inLog(step)];
    const found = await Promise.all(sources.map(async (source) => (await loadNew(client, source, known)).map((row) => ({ source, row }))));
    // Of a call that is in both, the log says more.
    const calls = new Map<string, RealCall>();
    for (const { source, row } of found.flat()) {
        const recorded = row[source.recorded] ?? "";
        if (isOfTrial(recorded)) continue;
        const { at, error } = source.factsOf(row);
        const call = { ...readCall(recorded), at: Date.parse(at), error, isLogged: source.isLog, recorded };
        calls.set(call.id, call);
    }
    return { rows: found.flat().map(({ source, row }) => row[source.key] ?? ""), calls: newestFirst([...calls.values()]) };
}
