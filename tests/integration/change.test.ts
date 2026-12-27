import { expect, test } from "vitest";
import { demoWorld } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { createPptbDataverseClient } from "../../src/adapters/pptb/pptbHost";
import { createQueryStore } from "../../src/app/queryStore";
import { loadSteps } from "../../src/core/steps";
import { isChangeStep, loadValues, prepareChange } from "../../src/core/change";

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const FABRIKAM = "6f1c2a40-0000-4000-8000-00000000acc1";
const PHONE = { name: "telephone1", label: "telephone1", type: "String", table: null, isOptional: true } as const;

async function openChange() {
    const world = demoWorld();
    const { client } = createFakeHost(world);
    const step = (await loadSteps(client, "Contoso.Sales")).find(({ message }) => message === "Update")!;
    if (!isChangeStep(step)) throw new Error("no change");
    const store = createQueryStore((id: string) => loadValues(client, step.table, id));
    const phone = () => {
        const { answer } = store.getState();
        return answer.status === "ready" ? answer.value.of(PHONE) : answer.status;
    };
    return { world, client, step, phone, read: store.getState().ask };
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

test("an answer PPTB could not read is no empty record", async () => {
    const { client, phone, read } = await openChange();
    const getJson = client.getJson.bind(client);
    client.getJson = (url) => (url.includes(CONTOSO) ? Promise.resolve({}) : getJson(url));
    await read(CONTOSO);
    expect(phone()).toBe("failed");
});

test("the user of PPTB is never asked about headers", async () => {
    const asked: unknown[][] = [];
    const client = createPptbDataverseClient({
        queryData: (...call) => {
            asked.push(call.filter((each) => each !== undefined));
            return Promise.resolve({ value: [] });
        },
    });
    await loadSteps(client, "Contoso.Sales");
    expect(asked).toEqual([[expect.stringContaining("sdkmessageprocessingsteps")]]);
});

test("the table of a lookup reaches the plug-in without the spaces around it", async () => {
    const { step } = await openChange();
    const column = { ...PHONE, name: "con_any", type: "EntityReference" } as const;
    const { inputs, problems } = prepareChange(step, CONTOSO, [{ name: "con_any", type: "EntityReference", table: "contact ", value: FABRIKAM, column }]);
    expect(problems).toEqual({});
    expect(inputs).toMatchObject([{ items: [{ name: "con_any", table: "contact", value: FABRIKAM }] }]);
});
