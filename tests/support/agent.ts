/** Calls the tool the way PPTB does for an AI: the entry, with the objects of the host on globalThis and a project on the disk. */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { demoWorld, ROOT, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import type { AgentAnswer } from "../../src/core/agent/agentTool";
import { HELPER_VERSION } from "../../src/core/helper";
import type { LocalStore } from "../../src/core/ports";
import { invokeHeadless } from "../../src/headless";

export const logs: string[] = [];
const context = { connectionId: "contoso", updateProgress: () => {}, logger: { info: (message: string) => logs.push(message) } };

let folder = "";

const onDisk = (path: string) => join(folder, path.slice(ROOT.length).replaceAll("\\", "/"));

/** Writes the project where the tool looks for it, and names its files as they are called there. */
export function toDisk(world: FakeWorld) {
    for (const [path, { text, changedAt }] of world.files) {
        mkdirSync(dirname(onDisk(path)), { recursive: true });
        writeFileSync(onDisk(path), text);
        utimesSync(onDisk(path), changedAt / 1000, changedAt / 1000);
    }
    const moved = (answer: string) => answer.replace(/C:(?:\\\\\w+)+\\\\(?=\w+\.cs)/g, `${folder}/Sales/`);
    world.names = moved(world.names);
    for (const run of world.runs) run.recording = moved(run.recording);
}

/** Connects the demo company, with its project in a folder of its own. */
export function connect(change: (world: FakeWorld) => void = () => {}): { world: FakeWorld; folder: string; localStore: LocalStore } {
    folder = mkdtempSync(join(tmpdir(), "plugkit-"));
    const world = demoWorld();
    world.helper = HELPER_VERSION;
    change(world);
    toDisk(world);
    const { client, actions, localStore } = createFakeHost(world);
    const { id, name, stage } = world.environment;
    Object.assign(globalThis, {
        dataverseAPI: {
            queryData: (url: string) => client.getJson(url),
            execute: ({ operationName, parameters }: { operationName: string; parameters: Record<string, unknown> }) =>
                actions.execute(operationName, parameters),
        },
        toolboxAPI: {
            settings: localStore,
            connections: { getActiveConnection: () => Promise.resolve({ id, name, url: "https://contoso.example", environment: stage }) },
        },
    });
    return { world, folder, localStore };
}

export function disconnect() {
    Reflect.deleteProperty(globalThis, "dataverseAPI");
    Reflect.deleteProperty(globalThis, "toolboxAPI");
    logs.length = 0;
    if (folder) rmSync(folder, { recursive: true });
    folder = "";
}

export const call = (input: unknown): Promise<AgentAnswer> => invokeHeadless(input, context);

/** Names the folder of the project, unless the input names another one. */
export async function resultOf(input: Record<string, unknown>): Promise<unknown> {
    const answer = await call({ folder, ...input });
    if (answer.status !== "success") throw new Error(answer.error);
    return answer.result;
}

export async function errorOf(input: Record<string, unknown>): Promise<string> {
    const answer = await call({ folder, ...input });
    if (answer.status !== "error") throw new Error("It did not fail.");
    return answer.error;
}
