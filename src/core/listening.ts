/** What the helper leaves in the environment while it listens for real calls (helper/Helper/Listen.cs): a step of its own, and a note for every call. */
import type { DataverseActions, DataverseClient } from "./ports";
import { atOnce, collectionUrl, getRows, textLiteral } from "./webApi";

/** The plug-in that writes the notes. */
export const LISTENER = "PluginToolkit.Listen";
const SUBJECT = "plugkit_call ";
const AT_ONCE = 10;

export const isNoteOf = (listener: string): string => `subject eq ${textLiteral(SUBJECT + listener)}`;

/** Deletes the step and its notes. @param listener Its id. Null for those of everybody. */
export async function endListening(client: DataverseClient, actions: DataverseActions, listener: string | null): Promise<void> {
    const steps = {
        select: ["sdkmessageprocessingstepid"],
        filter: listener ? `sdkmessageprocessingstepid eq ${listener}` : `plugintypeid/typename eq '${LISTENER}'`,
    };
    for (const { sdkmessageprocessingstepid: id } of await getRows<{ sdkmessageprocessingstepid: string }>(
        client,
        collectionUrl("sdkmessageprocessingsteps", steps),
    ))
        await actions.remove("sdkmessageprocessingstep", id);
    const notes = { select: ["annotationid"], filter: listener ? isNoteOf(listener) : `startswith(subject,'${SUBJECT}')` };
    const load = () => getRows<{ annotationid: string }>(client, collectionUrl("annotations", notes));
    // An answer holds 5,000 rows at most.
    for (let found = await load(); found.length; found = await load())
        await atOnce(AT_ONCE, found, ({ annotationid }) => actions.remove("annotation", annotationid));
}
