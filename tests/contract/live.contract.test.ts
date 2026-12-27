/** The same against a real Dev environment: DATAVERSE_URL=https://org.crm4.dynamics.com npm run test:contract:live. Leaves nothing there but rows in the plug-in trace log, which Dataverse deletes after a day. */
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { createLiveEnvironment, type LiveEnvironment } from "../support/liveEnvironment";
import { startLocalProgram } from "../support/localProgram";
import { runTarget } from "../../src/core/run";
import { STAGES } from "../../src/core/steps";
import { createDisk } from "../support/disk";
import { openBuild, planVisit, repeatRealCall, stepThrough, stepThroughVisit, watchAccount, toolContract, type ContractHost } from "./toolContract";

const SAMPLES = fileURLToPath(new URL("../../helper/Samples", import.meta.url));

describe.skipIf(!process.env.DATAVERSE_URL)("a real environment", () => {
    let live: LiveEnvironment;
    let host: ContractHost;

    afterAll(() => live.actions.remove("account", host.account.id));

    const visits = async () => {
        const url = `tasks?$select=activityid&$filter=_regardingobjectid_value eq ${host.account.id}`;
        return ((await live.client.getJson(url)) as { value: Array<{ activityid: string }> }).value;
    };

    /** Microsoft's own plug-ins have steps with images in every environment. */
    const assemblyWithImages = async () => {
        const url =
            "sdkmessageprocessingstepimages?$select=entityalias&$expand=sdkmessageprocessingstepid($select=name;$expand=plugintypeid($select=assemblyname))&$top=1";
        const { value } = (await live.client.getJson(url)) as { value: Array<{ sdkmessageprocessingstepid: { plugintypeid: { assemblyname: string } } }> };
        return value[0]!.sdkmessageprocessingstepid.plugintypeid.assemblyname;
    };

    const notes = new Map<string, unknown>();

    const registerStep = async (
        className: string,
        message: "Create" | "Update",
        stage: keyof typeof STAGES,
        table?: "task",
        isAsync = false,
        column = "telephone1",
    ) => {
        const first = async (url: string) => ((await live.client.getJson(url)) as { value: Array<Record<string, string>> }).value[0]!;
        const { plugintypeid } = await first(`plugintypes?$select=plugintypeid&$filter=typename eq '${className}'`);
        const { sdkmessageid } = await first(`sdkmessages?$select=sdkmessageid&$filter=name eq '${message}'`);
        const ofTable = `_sdkmessageid_value eq ${sdkmessageid} and primaryobjecttypecode eq '${table ?? "account"}'`;
        const { sdkmessagefilterid } = await first(`sdkmessagefilters?$select=sdkmessagefilterid&$filter=${ofTable}`);
        const id = await live.create("sdkmessageprocessingsteps", {
            name: "Plugin Toolkit: contract",
            stage: STAGES[stage],
            mode: isAsync ? 1 : 0,
            rank: 1,
            supporteddeployment: 0,
            ...(message === "Update" && { filteringattributes: column }),
            "plugintypeid@odata.bind": `/plugintypes(${plugintypeid})`,
            "sdkmessageid@odata.bind": `/sdkmessages(${sdkmessageid})`,
            "sdkmessagefilterid@odata.bind": `/sdkmessagefilters(${sdkmessagefilterid})`,
        });
        const isAfter = stage === "PostOperation";
        if (!table)
            await live.create("sdkmessageprocessingstepimages", {
                name: isAfter ? "after" : "before",
                entityalias: isAfter ? "after" : "before",
                imagetype: isAfter ? 1 : 0,
                messagepropertyname: message === "Create" ? "Id" : "Target",
                attributes: "name,telephone1",
                "sdkmessageprocessingstepid@odata.bind": `/sdkmessageprocessingsteps(${id})`,
            });
        const telephone1 = "030 12 34";
        const { name } = host.account;
        return {
            id,
            click: async () => {
                if (message === "Create") return live.actions.remove("account", await live.create("accounts", { name, telephone1 }));
                await live.actions.update("account", host.account.id, { [column]: telephone1 });
                return live.actions.update("account", host.account.id, { [column]: "030 99" });
            },
        };
    };

    /** The Custom API refuses everything that is no call of it, and the plug-in that listens does nothing without a configuration. */
    const refusingStep: ContractHost["refusingStep"] = (message, stage, table) => registerStep("PluginToolkit.RunApi", message, stage, table);
    const quietStep: ContractHost["quietStep"] = (isAsync, column) =>
        registerStep("PluginToolkit.Listen", "Update", isAsync ? "PostOperation" : "PreOperation", undefined, isAsync, column);

    toolContract(
        async () => {
            live = await createLiveEnvironment(process.env.DATAVERSE_URL!);
            const name = `Plugin Toolkit ${Date.now()}`;
            host = {
                ...live,
                files: createDisk(),
                startLocal: startLocalProgram,
                folder: SAMPLES,
                assembly: "PluginToolkit.Helper",
                assemblyOfSteps: await assemblyWithImages(),
                account: { id: await live.create("accounts", { name, telephone1: "030 99" }), name },
                localStore: { get: (key) => Promise.resolve(notes.get(key) ?? null), set: (key, value) => Promise.resolve(void notes.set(key, value)) },
                refusingStep,
                quietStep,
            };
            return host;
        },
        () => {
            test("nothing stays after a trial, and the data does when the user wants it", async () => {
                const build = await openBuild(host);
                await planVisit(host, build);
                await stepThroughVisit(host, build);
                expect(await visits()).toHaveLength(0);
                await planVisit(host, build, true);
                const [visit, ...others] = await visits();
                expect(others).toHaveLength(0);
                await live.actions.remove("task", visit!.activityid);
            });

            test("a write that Dataverse refuses takes the earlier ones back, on the computer of the user too", async () => {
                const target = { className: "Contoso.Sales.Stubborn", api: null, step: null };
                const order = { build: await openBuild(host), target, inputs: [] };
                const inEnvironment = await runTarget(host.files, host.actions, { ...order, keep: false });
                const { recording } = await stepThrough(host, order);
                for (const { crash, calls } of [inEnvironment, recording]) {
                    expect(crash).toBeNull();
                    expect(calls.map(({ message, error }) => [message, error !== null])).toEqual([
                        ["Create", false],
                        ["Delete", true],
                        ["Retrieve", true],
                        ["Create", true],
                    ]);
                }
            });

            test("a step after saving finds the change, and nothing of it stays", async () => {
                const { crash, calls } = await watchAccount(host, await openBuild(host), "PostOperation");
                expect(crash).toBeNull();
                expect(calls.map(({ message, table }) => [message, table])).toEqual([["Create", "task"]]);
                const account = await live.client.getJson(`accounts(${host.account.id})?$select=telephone1`);
                expect(account).toMatchObject({ telephone1: "030 99" });
                expect(await visits()).toHaveLength(0);
            });

            test("a new record has the id the user has chosen, and is gone after the trial", async () => {
                const id = randomUUID();
                const { crash, outputs, calls } = await watchAccount(host, await openBuild(host), "PostOperation", id);
                expect(crash).toBeNull();
                expect(outputs).toMatchObject([{ name: "id", text: id }]);
                expect(calls[0]!.request).toContain(`regardingobjectid: account ${id}`);
                expect(await live.client.getJson(`accounts?$select=name&$filter=accountid eq ${id}`)).toMatchObject({ value: [] });
            });

            test("a real call after saving finds its change again, also when Dataverse has taken it back", { timeout: 150_000 }, async () => {
                for (const message of ["Update", "Create"] as const) {
                    const { crash, calls } = await repeatRealCall(host, message, "PostOperation");
                    expect(crash).toBeNull();
                    expect(calls.map(({ message, table }) => [message, table])).toEqual([["Create", "task"]]);
                    expect(calls[0]!.request).toContain('subject: "Call 030 12 34"');
                }
                expect(await visits()).toHaveLength(0);
                expect(await live.client.getJson(`accounts?$select=name&$filter=name eq '${host.account.name}'`)).toMatchObject({ value: [{}] });
            });

            test("a build that lacks a file says so, also after a run that had it", async () => {
                const folder = await mkdtemp(join(tmpdir(), "plugkit-"));
                try {
                    await cp(join(SAMPLES, "Sales"), folder, { recursive: true });
                    const bin = join(folder, "bin/Debug/net462");
                    const pricing = join(bin, "Contoso.Pricing.dll");
                    const lacking = { ...host, folder };
                    await planVisit(lacking, await openBuild(lacking));
                    await rm(pricing);
                    expect((await openBuild(lacking)).missing).toEqual(["Contoso.Pricing"]);
                } finally {
                    await rm(folder, { recursive: true });
                }
            });
        },
    );
});
