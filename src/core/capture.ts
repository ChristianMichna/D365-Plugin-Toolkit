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
interface Before {
    step: string;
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

/** From now on Dataverse records the calls of the step. */
export async function startCapture({ client, actions, localStore }: Host, address: string, step: string): Promise<void> {
    await endCapture({ client, actions, localStore }, address);
    const url = collectionUrl("sdkmessageprocessingsteps", { select: ["ismanaged"], filter: `sdkmessageprocessingstepid eq ${step}` });
    const [row] = await getRows<{ ismanaged: boolean }>(client, url);
    if (!row) throw new ProblemError("noStep", step);
    // A change of a managed step would stay as a layer above its solution.
    if (row.ismanaged) throw new ProblemError("managed", step);
    const { organizationid: organization, plugintracelogsetting: setting } = await loadSetting(client);
    // First the note, because the window can close at any time.
    await localStore.set(keyOf(address), { step, organization, setting } satisfies Before);
    await actions.update("sdkmessageprocessingstep", step, { enablepluginprofiler: true });
    if (setting !== ALL) await actions.update("organization", organization, { plugintracelogsetting: ALL });
}

/** Puts back what `startCapture` has changed, also when that was in a window that is closed by now. */
export async function endCapture({ client, actions, localStore }: Host, address: string): Promise<void> {
    const before = (await localStore.get(keyOf(address))) as Before | null;
    if (!before) return;
    // Whoever has changed the setting in between has the last word.
    if (before.setting !== ALL && (await loadSetting(client)).plugintracelogsetting === ALL)
        await actions.update("organization", before.organization, { plugintracelogsetting: before.setting });
    const url = collectionUrl("sdkmessageprocessingsteps", { select: ["enablepluginprofiler"], filter: `sdkmessageprocessingstepid eq ${before.step}` });
    // The user may have deleted the step meanwhile.
    for (const { enablepluginprofiler } of await getRows<{ enablepluginprofiler: boolean }>(client, url))
        if (enablepluginprofiler) await actions.update("sdkmessageprocessingstep", before.step, { enablepluginprofiler: false });
    await localStore.set(keyOf(address), null);
}

interface LogRow {
    plugintracelogid: string;
    performanceexecutionstarttime: string;
    messagename: string;
    primaryentity: string | null;
    exceptiondetails: string | null;
    profile: string | null;
}

/** "System.ServiceModel.FaultException`1[…]: No revenue.\nat …" */
const errorOf = (details: string | null): string | null =>
    details ? (/^[\w.`]+(?:\[.*?\])?: (.*)/.exec(details)?.[1] ?? details.split("\n")[0] ?? details) : null;

/** The newest calls of the step in the log, which Dataverse clears after a day. A row can take half a minute to get there. */
export async function loadRealCalls(client: DataverseClient, step: string): Promise<RealCall[]> {
    const url = collectionUrl("plugintracelogs", {
        select: ["plugintracelogid", "performanceexecutionstarttime", "messagename", "primaryentity", "exceptiondetails", "profile"],
        filter: `pluginstepid eq ${step}`,
        order: "createdon desc",
        top: MOST_CALLS,
    });
    return (await getRows<LogRow>(client, url))
        .flatMap(({ plugintracelogid, performanceexecutionstarttime, messagename, primaryentity, exceptiondetails, profile }): RealCall[] =>
            // Others were logged and not recorded.
            profile
                ? [
                      {
                          id: plugintracelogid,
                          at: Date.parse(performanceexecutionstarttime),
                          message: messagename,
                          table: primaryentity && primaryentity !== "none" ? primaryentity : null,
                          error: errorOf(exceptiondetails),
                          recorded: profile,
                      },
                  ]
                : [],
        )
        .sort((a, b) => b.at - a.at);
}
