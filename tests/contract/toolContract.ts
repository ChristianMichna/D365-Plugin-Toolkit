/** What the tool relies on in Dataverse and on the disk. The demo and a real environment have to agree. */
import { beforeAll, expect, test } from "vitest";
import type { WorkspaceHost } from "../../src/app/workspaceStore";
import { describeBuild, findBuild, findProjects, type KnownBuild } from "../../src/core/build";
import { loadCustomApis } from "../../src/core/customApis";
import { installHelper, loadHelperState, removeHelper, type Input } from "../../src/core/helper";
import { checkNames } from "../../src/core/names";
import { findRecords } from "../../src/core/records";
import type { Call, Recording } from "../../src/core/recording";
import { readSources, runTarget } from "../../src/core/run";

export interface ContractHost extends Pick<WorkspaceHost, "client" | "actions" | "files"> {
    /** Of the sample builds. */
    folder: string;
    /** An assembly that a Custom API with one parameter belongs to. */
    assembly: string;
    account: { id: string; name: string };
}

export const planVisit = (host: ContractHost, build: KnownBuild, keep = false): Promise<Recording> => {
    const inputs: Input[] = [{ name: "Account", type: "EntityReference", table: "account", value: host.account.id }];
    return runTarget(host.files, host.actions, build, { className: "Contoso.Sales.PlanVisit", api: null }, inputs, keep);
};

export async function openBuild({ files, actions, folder }: ContractHost): Promise<KnownBuild> {
    const project = (await findProjects(files, folder)).find(({ name }) => name === "Contoso.Sales")!;
    return describeBuild(files, actions, await findBuild(files, project));
}

/** @param more Tests that need the helper too, which is gone at the end. */
export function toolContract(open: () => Promise<ContractHost>, more: () => void = () => {}) {
    let host: ContractHost;
    beforeAll(async () => {
        host = await open();
        if ((await loadHelperState(host.client)).kind !== "ready") await installHelper(host.actions);
    });

    test("the helper arrives as a solution of its own", async () => {
        expect(await loadHelperState(host.client)).toEqual({ kind: "ready" });
    });

    test("a Custom API names its class and its parameters", async () => {
        const apis = await loadCustomApis(host.client, host.assembly);
        expect(apis.length).toBeGreaterThan(0);
        for (const api of apis) {
            expect(api.className).toContain(".");
            expect(api.fields[0]).toMatchObject({ name: expect.stringMatching(/\w/) as string, type: expect.stringMatching(/\w/) as string });
        }
        expect(await loadCustomApis(host.client, "Nobody's.Assembly")).toEqual([]);
    });

    test("a record is found by its name and by its id", async () => {
        const { id, name } = host.account;
        expect(await findRecords(host.client, "account", name.slice(1))).toContainEqual({ id, name });
        expect(await findRecords(host.client, "account", id)).toEqual([{ id, name }]);
        expect((await findRecords(host.client, "account", "")).length).toBeGreaterThan(1);
        await expect(findRecords(host.client, "plugkit_nothing", "")).rejects.toMatchObject({ problem: "noTable" });
    });

    test("the helper says what is in a build and gets what it needs", async () => {
        const build = await openBuild(host);
        expect(build).toMatchObject({ assembly: "Contoso.Sales", version: "1.5.0.0", missing: [] });
        expect(build.classes).toContain("Contoso.Sales.PlanVisit");
        expect(build.dependencies.map((path) => path.replace(/.*[\\/]/, ""))).toContain("Contoso.Pricing.dll");
    });

    test("names in the code that the environment does not have are found without a run", async () => {
        const { wrong } = await checkNames(host.files, host.actions, host.client, await openBuild(host));
        const found = wrong.filter(({ places }) => places.some(({ method }) => method === "Names.Run"));
        expect(found.map(({ table, name }) => [table, name].filter(Boolean).join(".")).sort()).toEqual([
            "account.accountidx",
            "account.namex",
            "account.ratingx",
            "account.revenuex",
            "account.statuscodex",
            "accountx",
            "contact.createdonx",
            "contact.emailx",
            "contact.lastnamex",
            "contact.statecodex",
            "descriptionx",
            "task.subjectx",
        ]);
        expect(found.find(({ name }) => name === "revenuex")?.similar).toBe("revenue");
        // Whatever ends in x is wrong. Everything else is there, also columns that hundreds of tables have.
        const inSample = wrong.filter(({ places }) => places.some(({ method }) => method.startsWith("Names.")));
        expect(inSample.filter(({ name }) => !name.endsWith("x"))).toEqual([]);
        expect(inSample).toHaveLength(46);
    });

    test("a run answers with every line, the calls and the code behind them", async () => {
        const build = await openBuild(host);
        const recording = await planVisit(host, build);
        expect(recording.crash).toBeNull();
        expect(recording.outputs.map(({ name, text }) => [name, text.split(" ")[0]])).toEqual([
            ["Visit", "task"],
            ["Open", "0"],
        ]);
        expect(recording.calls.map(({ message, table }) => [message, table])).toEqual([
            ["Retrieve", "account"],
            ["Create", "task"],
            ["RetrieveMultiple", "task"],
        ]);
        const sources = await readSources(host.files, recording, build.builtAt);
        const lineOf = ({ step }: Call) => {
            const { file, line } = recording.steps[step!]!;
            return sources[file]!.lines[line - 1];
        };
        expect(lineOf(recording.calls[1]!)).toContain("service.Create(visit)");
    });

    more();

    test("the helper leaves nothing behind", async () => {
        await removeHelper(host.client, host.actions);
        expect(await loadHelperState(host.client)).toEqual({ kind: "missing" });
        expect(await loadCustomApis(host.client, "PluginToolkit.Helper")).toEqual([]);
    });
}
