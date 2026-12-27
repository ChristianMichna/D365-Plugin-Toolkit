import { expect, test, vi } from "vitest";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { bindToEnvironment } from "../../src/app/boundHost";
import { createWorkspaceStore } from "../../src/app/workspaceStore";
import { HELPER_VERSION } from "../../src/core/helper";
import { nameOf, targetsOf } from "../../src/core/run";

const BIN = "C:\\Source\\Contoso\\Sales\\bin";

function open(change: (world: FakeWorld) => void = () => {}) {
    const world = demoWorld();
    world.helper = HELPER_VERSION;
    change(world);
    const host = createFakeHost(world);
    const store = createWorkspaceStore(host);
    return { world, host, store, state: () => store.getState() };
}

async function openProject(change?: (world: FakeWorld) => void) {
    const opened = open(change);
    await opened.state().open();
    await opened.state().chooseFolder();
    await vi.waitFor(() => expect(opened.state().callers.status).not.toBe("loading"));
    return opened;
}

test("brings the helper into an environment that has none, and knows it afterwards", async () => {
    const { state } = open((world) => (world.helper = null));
    await state().open();
    expect(state().helper).toEqual({ status: "ready", value: { kind: "missing" } });
    await state().install();
    expect(state().helper).toEqual({ status: "ready", value: { kind: "ready" } });
});

test.each([
    ["0.9.12.3", "older"],
    ["1.0.10.0", "newer"],
])("tells a helper of version %s from its own", async (version, kind) => {
    const { state } = open((world) => (world.helper = version));
    await state().open();
    expect(state().helper).toEqual({ status: "ready", value: { kind, version } });
});

test("says that Dataverse is busy with another solution", async () => {
    const { host, state } = open((world) => (world.helper = null));
    host.actions.execute = () => Promise.reject(new Error("Cannot start the requested operation [Import]. 0x80071151"));
    await state().install();
    expect(state().installing).toMatchObject({ status: "failed", reason: "busy" });
});

test.each(["Production", "Test", "UAT"])("touches nothing in an environment called %s", async (stage) => {
    const { host, state } = open((world) => (world.environment.stage = stage));
    host.client.getJson = () => Promise.reject(new Error("must not be asked"));
    await state().open();
    expect(state().place).toMatchObject({ value: { isAllowed: false } });
    expect(state().helper.status).toBe("idle");
});

test("finds the plug-in project, its newest build and the Custom APIs that call it", async () => {
    const { state } = await openProject((world) => {
        world.files.set(`${BIN}\\Release\\net462\\Contoso.Sales.dll`, { text: "Contoso.Sales", changedAt: 1 });
    });
    // Neither the project of the tests nor a library without the SDK.
    expect(state().projects).toMatchObject({ value: [{ name: "Contoso.Sales" }] });
    const { build, callers } = state();
    if (build.status !== "ready" || callers.status !== "ready") throw new Error("not ready");
    expect(build.value).toMatchObject({ assembly: "Contoso.Sales", version: "1.5.0.0", dll: `${BIN}\\Debug\\net462\\Contoso.Sales.dll`, missing: [] });
    // Sent along without being asked, because the helper has named it.
    expect(build.value.dependencies).toEqual([`${BIN}\\Debug\\net462\\Contoso.Pricing.dll`]);
    expect(targetsOf(build.value, callers.value).map((target) => [nameOf(target), target.api?.name])).toEqual([
        ["ApproveOpportunity", "con_ApproveOpportunity"],
        ["PlanVisit", "con_PlanVisit"],
        ["WatchAccount", undefined],
        ["WatchAccount", undefined],
        ["CleanPhone", undefined],
    ]);
    expect(callers.value.apis[0]?.fields).toEqual([
        { name: "Target", label: "Opportunity", type: "EntityReference", table: "opportunity", isOptional: false },
        { name: "Comment", label: "Comment", type: "String", table: null, isOptional: true },
    ]);
});

test("finds a project that has the SDK only through another one", async () => {
    const { state } = await openProject((world) => {
        world.files.set("C:\\Source\\Contoso\\Service\\Contoso.Service.csproj", {
            text: `<ProjectReference Include="..\\Sales\\Contoso.Sales.csproj" />`,
            changedAt: 1,
        });
    });
    expect(state().projects).toMatchObject({ value: [{ name: "Contoso.Sales" }, { name: "Contoso.Service" }] });
});

test("a Custom API of a table gets the record it is called for", async () => {
    const { state } = await openProject((world) => {
        world.customApis = world.customApis
            .slice(1)
            .map((api) => ({ ...api, bindingtype: 1, boundentitylogicalname: "account", CustomAPIRequestParameters: [] }));
    });
    expect(state().callers).toMatchObject({ value: { apis: [{ fields: [{ name: "Target", type: "EntityReference", table: "account" }] }] } });
});

test("names the files a build lacks", async () => {
    const { state } = await openProject((world) => world.files.delete(`${BIN}\\Debug\\net462\\Contoso.Pricing.dll`));
    expect(state().build).toMatchObject({ status: "ready", value: { missing: ["Contoso.Pricing"], dependencies: [] } });
});

test("says where it has looked when nothing is built", async () => {
    const { state } = await openProject((world) => {
        for (const path of [...world.files.keys()]) if (path.startsWith(BIN)) world.files.delete(path);
    });
    expect(state().build).toEqual({ status: "failed", reason: "noBuild", message: BIN });
});

test("reads a build anew only when it has changed", async () => {
    const { world, host, state } = await openProject();
    const { execute } = host.actions;
    let asked = 0;
    host.actions.execute = (...call) => execute(...call).finally(() => asked++);
    await state().refresh();
    expect(asked).toBe(0);
    world.files.get(`${BIN}\\Debug\\net462\\Contoso.Sales.dll`)!.changedAt += 1;
    world.classes["Contoso.Sales"]!.push("Contoso.Sales.Escalate");
    await state().refresh();
    expect(state().build).toMatchObject({ value: { classes: expect.arrayContaining(["Contoso.Sales.Escalate"]) as string[] } });
});

test("looks for a file the build lacks until it is there", async () => {
    const pricing = `${BIN}\\Debug\\net462\\Contoso.Pricing.dll`;
    const { world, state } = await openProject((each) => each.files.delete(pricing));
    world.files.set(pricing, { text: "Contoso.Pricing", changedAt: 1 });
    await state().refresh();
    expect(state().build).toMatchObject({ value: { missing: [], dependencies: [pricing] } });
});

test("a build whose description comes late still gets its Custom APIs", async () => {
    vi.useFakeTimers();
    try {
        const { host, state } = open();
        const { execute } = host.actions;
        host.actions.execute = async (...call) => {
            await new Promise((resolve) => setTimeout(resolve, 20_000));
            return execute(...call);
        };
        await state().open();
        const chosen = state().chooseFolder();
        await vi.advanceTimersByTimeAsync(31_000);
        await chosen;
        expect(state().build).toMatchObject({ status: "failed", reason: "timeLimit" });
        await vi.advanceTimersByTimeAsync(31_000);
        expect(state().build.status).toBe("ready");
        expect(state().callers).toMatchObject({ status: "ready", value: { apis: [{ name: "con_ApproveOpportunity" }, { name: "con_PlanVisit" }] } });
    } finally {
        vi.useRealTimers();
    }
});

test("an old answer about the steps does not take the place of a newer one", async () => {
    const { host, state, world } = await openProject();
    const getJson = host.client.getJson.bind(host.client);
    let answerLate = () => {};
    const held = new Promise<void>((resolve) => (answerLate = resolve));
    host.client.getJson = async (url) => {
        const answer = await getJson(url);
        if (url.startsWith("sdkmessageprocessingsteps")) await held;
        return answer;
    };
    const first = state().findCallers();
    await Promise.resolve();
    host.client.getJson = getJson;
    world.steps[0]!.configuration = "Ring";
    await state().findCallers();
    answerLate();
    await first;
    expect(state().callers).toMatchObject({ value: { steps: [{ configuration: null }, { configuration: "Ring" }] } });
});

test("the known steps stay when the environment does not answer once", async () => {
    const { host, state } = await openProject();
    host.client.getJson = () => Promise.reject(new Error("503"));
    await state().findCallers();
    expect(state().callers).toMatchObject({ status: "ready", value: { steps: [{}, {}] } });
});

test("another look in the background leaves a failure in view until there is an answer", async () => {
    const { host, state, world } = await openProject();
    const getJson = host.client.getJson.bind(host.client);
    await state().selectProject(null);
    host.client.getJson = () => Promise.reject(new Error("503"));
    await state().chooseFolder();
    await vi.waitFor(() => expect(state().callers.status).toBe("failed"));
    world.files.get(`${BIN}\\Debug\\net462\\Contoso.Sales.dll`)!.changedAt += 1000;
    await state().refresh();
    expect(state().callers.status).toBe("failed");
    host.client.getJson = getJson;
    const looking = state().findCallers(true);
    expect(state().callers.status).toBe("failed");
    await looking;
    expect(state().callers.status).toBe("ready");
});

test("the time limit of a second try takes nothing away that the first one has brought", async () => {
    vi.useFakeTimers();
    try {
        const { host, state } = open();
        const { execute } = host.actions;
        host.actions.execute = async (...call) => {
            await new Promise((resolve) => setTimeout(resolve, 18_000));
            return execute(...call);
        };
        await state().open();
        void state().chooseFolder();
        await vi.advanceTimersByTimeAsync(31_000);
        expect(state().build.status).toBe("failed");
        void state().selectProject(state().project);
        for (const seconds of [6, 25, 10]) {
            await vi.advanceTimersByTimeAsync(seconds * 1_000);
            expect([state().build.status, state().callers.status]).toEqual(["ready", "ready"]);
        }
    } finally {
        vi.useRealTimers();
    }
});

test("does not ask again and again about a file that is not there", async () => {
    const { host, state } = await openProject((each) => each.files.delete(`${BIN}\\Debug\\net462\\Contoso.Pricing.dll`));
    host.actions.execute = () => Promise.reject(new Error("must not be asked"));
    await expect(state().refresh()).resolves.toMatchObject({ missing: ["Contoso.Pricing"] });
});

test("the Custom APIs of a project that was left do not reach the next one", async () => {
    const { host, state } = await openProject();
    const { client } = host;
    const getJson = client.getJson.bind(client);
    const answers: Array<() => void> = [];
    host.client.getJson = async (url) => {
        const answer = await getJson(url);
        if (answers.length === 0) await new Promise<void>((resolve) => answers.push(resolve));
        return answer;
    };
    const slow = state().findCallers();
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    await state().selectProject(null);
    answers[0]!();
    await slow;
    expect(state().callers).toEqual({ status: "idle" });
});

test("changes nothing in an environment it was not opened for", async () => {
    const { world, host } = open((each) => (each.helper = null));
    const bound = bindToEnvironment(host);
    const state = createWorkspaceStore(bound).getState;
    await state().open();
    // PPTB has not told the window yet.
    world.environment = { ...world.environment, stage: "Production" };
    await state().install();
    expect(state().installing).toMatchObject({ status: "failed", reason: "moved" });
    expect(world.helper).toBeNull();
    await expect(bound.client.getJson("accounts")).rejects.toMatchObject({ problem: "moved" });
});

test("keeps the helper it knows while Dataverse does not answer", async () => {
    const { host, state } = await openProject();
    host.client.getJson = () => Promise.reject(new Error("Failed to fetch"));
    await state().checkHelper();
    expect(state().helper).toEqual({ status: "ready", value: { kind: "ready" } });
});

test("keeps the build in view while a new one is being written", async () => {
    const { world, state } = await openProject();
    world.files.delete(`${BIN}\\Debug\\net462\\Contoso.Sales.dll`);
    await expect(state().refresh()).rejects.toMatchObject({ problem: "noBuild" });
    expect(state().build).toMatchObject({ status: "ready", value: { assembly: "Contoso.Sales" } });
});

test("suggests the folder of the last time", async () => {
    const { host, state } = await openProject();
    let suggested: string | null = null;
    host.files.chooseFolder = (folder) => Promise.resolve(((suggested = folder), null));
    await state().chooseFolder();
    expect(suggested).toBe("C:\\Source\\Contoso");
    // Nobody has chosen another one, so everything stays.
    expect(state().project?.name).toBe("Contoso.Sales");
});
