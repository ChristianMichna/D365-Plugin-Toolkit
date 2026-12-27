/** The same against a real Dev environment: DATAVERSE_URL=https://org.crm4.dynamics.com npm run test:contract:live. Leaves nothing there. */
import { randomUUID } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { createLiveEnvironment, type LiveEnvironment } from "../support/liveEnvironment";
import { createDisk } from "../support/disk";
import { openBuild, planVisit, watchAccount, toolContract, type ContractHost } from "./toolContract";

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

    toolContract(
        async () => {
            live = await createLiveEnvironment(process.env.DATAVERSE_URL!);
            const name = `Plugin Toolkit ${Date.now()}`;
            host = {
                ...live,
                files: createDisk(),
                folder: SAMPLES,
                assembly: "PluginToolkit.Helper",
                assemblyOfSteps: await assemblyWithImages(),
                account: { id: await live.create("accounts", { name, telephone1: "030 99" }), name },
            };
            return host;
        },
        () => {
            test("nothing stays after a trial, and the data does when the user wants it", async () => {
                const build = await openBuild(host);
                await planVisit(host, build);
                expect(await visits()).toHaveLength(0);
                await planVisit(host, build, true);
                const [visit, ...others] = await visits();
                expect(others).toHaveLength(0);
                await live.actions.remove("task", visit!.activityid);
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
