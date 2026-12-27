/** The helper: a Custom API that runs a build in the sandbox of the environment and records it (helper/). The tool brings it along. */
import { dll, version } from "virtual:helper";
import { messageOf, ProblemError } from "./errors";
import { packageFile } from "./helperSolution";
import { endListening } from "./listening";
import type { DataverseActions, DataverseClient } from "./ports";
import { collectionUrl, getRows, textLiteral } from "./webApi";
import { pack, unpack } from "./wire";

/** The Custom API of the helper. */
export const API = "plugkit_Run";
const IS_HELPER = `uniquename eq ${textLiteral("plugkit_helper")}`;
export const HELPER_VERSION = version;

export type HelperState = { kind: "missing" } | { kind: "ready" } | { kind: "older" | "newer"; version: string };

function compareVersions(one: string, other: string): number {
    const [a, b] = [one, other].map((text) => text.split(".").map(Number));
    return a?.map((part, index) => part - (b?.[index] ?? 0)).find((difference) => difference !== 0) ?? 0;
}

export async function loadHelperState(client: DataverseClient): Promise<HelperState> {
    const url = collectionUrl("solutions", { select: ["version"], filter: IS_HELPER });
    const [installed] = await getRows<{ version: string }>(client, url);
    if (!installed) return { kind: "missing" };
    const difference = compareVersions(installed.version, version);
    if (difference === 0) return { kind: "ready" };
    return { kind: difference < 0 ? "older" : "newer", version: installed.version };
}

/** Dataverse installs one solution at a time and refuses every other one with this code. */
const BUSY = "0x80071151";

/** Brings the helper into the environment, or a newer one, as a managed solution of its own. Whoever deletes that solution removes all of it. */
export async function installHelper(actions: DataverseActions): Promise<void> {
    try {
        await actions.execute("ImportSolution", {
            CustomizationFile: packageFile(dll, version),
            ImportJobId: crypto.randomUUID(),
            OverwriteUnmanagedCustomizations: false,
            PublishWorkflows: false,
        });
    } catch (error) {
        throw messageOf(error).includes(BUSY) ? new ProblemError("busy", messageOf(error)) : error;
    }
}

/** Deleting its solution removes the helper with everything that came with it. */
export async function removeHelper(client: DataverseClient, actions: DataverseActions): Promise<void> {
    // Dataverse keeps a plug-in as long as something uses it.
    await endListening(client, actions, null);
    const url = collectionUrl("solutions", { select: ["solutionid"], filter: IS_HELPER });
    for (const { solutionid } of await getRows<{ solutionid: string }>(client, url)) await actions.remove("solution", solutionid);
}

/** One value for the plug-in, written the same in every language: 1.5, true, 2026-12-31T10:00:00Z. For a record its id. */
export interface Input {
    name: string;
    type: InputType;
    value: string | null;
    table?: string;
    /** The columns of a record, or the texts of a list. */
    items?: Input[];
}

/** In the order of their numbers in Dataverse. */
export const INPUT_TYPES = [
    "Boolean",
    "DateTime",
    "Decimal",
    "Entity",
    "EntityCollection",
    "EntityReference",
    "Float",
    "Integer",
    "Money",
    "Picklist",
    "String",
    "StringArray",
    "Guid",
] as const;
export type InputType = (typeof INPUT_TYPES)[number];

/** See `Step` in helper/Helper/Contract.cs. */
export interface HelperStep {
    id: string | null;
    name: string;
    message: string;
    table: string | null;
    stage: number;
    mode: 0 | 1;
    configuration: string | null;
    userId: string | null;
    images: Array<{ alias: string; type: number; columns: string[] | null }>;
}

export type HelperRequest =
    /** See `Listen` in helper/Helper. The listener is the id its step gets. */
    | { do: "listen"; step: { id: string }; listener: string }
    | { do: "describe"; assembly: string; dependencies: string[] }
    | { do: "names"; assembly: string; symbols: string | null; dependencies: string[] }
    | {
          do: "run";
          assembly: string;
          symbols: string | null;
          dependencies: string[];
          className: string;
          message: string;
          inputs: Input[];
          step: HelperStep | null;
          /** See `RealCall`. The message and the inputs are in there then. */
          call: string | null;
          keep: boolean;
      };

/** After an update some servers of Dataverse still have the version before. They refuse, and a moment later another one answers. */
const TRIES = 8;
const PAUSE_MS = 1_500;

export const packRequest = (request: HelperRequest): string => pack({ helper: version, ...request });

export const askHelper = async (actions: DataverseActions, request: HelperRequest): Promise<unknown> =>
    unpack(await sendToHelper(actions, packRequest(request)));

/** Both are packed. A trial run answers with an error, because only that makes Dataverse roll everything back. */
export async function sendToHelper(actions: DataverseActions, packed: string): Promise<string> {
    for (let tries = 1; ; tries++) {
        try {
            const { Answer } = (await actions.execute(API, { Request: packed })) as { Answer?: string };
            if (!Answer) throw new ProblemError("incomplete", "The answer of the helper is empty.");
            return Answer;
        } catch (error) {
            const message = messageOf(error);
            const answer = /PTK1:([\w-]+)/.exec(message)?.[1];
            if (answer) return answer;
            const other = /PTK1-VERSION:([\d.]+)/.exec(message)?.[1];
            if (!other) throw error;
            if (tries === TRIES) throw new ProblemError("switching", `Dataverse still answers with version ${other} of the helper.`);
            await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
        }
    }
}
