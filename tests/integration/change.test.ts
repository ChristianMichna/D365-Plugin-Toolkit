import { expect, test } from "vitest";
import { demoWorld } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { createPptbDataverseClient } from "../../src/adapters/pptb/pptbHost";
import { createChangeStore } from "../../src/app/changeStore";
import { loadSteps } from "../../src/core/steps";
import { isChangeStep, loadValues } from "../../src/core/change";

const [CONTOSO, FABRIKAM] = ["6f1c2a40-0000-4000-8000-00000000acc0", "6f1c2a40-0000-4000-8000-00000000acc1"];
const PHONE = { name: "telephone1", label: "telephone1", type: "String", table: null, isOptional: true } as const;
const OWNER = { ...PHONE, name: "ownerid", type: "EntityReference" } as const;

async function openChange() {
    const world = demoWorld();
    const { client } = createFakeHost(world);
    const step = (await loadSteps(client, "Contoso.Sales")).find(({ message }) => message === "Update")!;
    if (!isChangeStep(step)) throw new Error("no change");
    const store = createChangeStore(client, step);
    const phone = () => {
        const { values } = store.getState();
        return values.status === "ready" ? values.value(PHONE) : values.status;
    };
    return { world, client, phone, read: store.getState().readRecord };
}

test("a late answer about one record does not show as the values of the next", async () => {
    const { client, phone, read } = await openChange();
    const getJson = client.getJson.bind(client);
    let answerLate = () => {};
    const held = new Promise<void>((resolve) => (answerLate = resolve));
    client.getJson = async (url) => {
        const answer = await getJson(url);
        if (url.includes(CONTOSO)) await held;
        return answer;
    };
    const first = read(CONTOSO);
    expect(phone()).toBe("loading");
    await read(FABRIKAM);
    answerLate();
    await first;
    expect(phone()).toBe("089 55");
});

test("known values stay in view until there is a better answer", async () => {
    const { world, client, phone, read } = await openChange();
    await read(CONTOSO);
    world.tables.account!.rows[0]!.telephone1 = "030 11";
    const again = read(CONTOSO);
    expect(phone()).toBe("030 99");
    await again;
    expect(phone()).toBe("030 11");
    client.getJson = () => Promise.reject(new Error("503"));
    await read(CONTOSO);
    expect(phone()).toBe("030 11");
    await read(FABRIKAM);
    expect(phone()).toBe("failed");
});

test("PPTB is asked for the names behind the ids", async () => {
    const { client } = await openChange();
    const row = { _ownerid_value: CONTOSO };
    // Like Dataverse, which only sends them to those who ask.
    const queryData = async (url: string, _target?: unknown, headers?: Record<string, string>) =>
        (url.startsWith("EntityDefinitions")
            ? await client.getJson(url)
            : headers?.Prefer === 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"'
              ? { ...row, "_ownerid_value@OData.Community.Display.V1.FormattedValue": "Anna Berger" }
              : row) as { value: Array<Record<string, unknown>> };
    const values = await loadValues(createPptbDataverseClient({ queryData }), "account", CONTOSO);
    expect(values(OWNER)).toBe("Anna Berger");
});
