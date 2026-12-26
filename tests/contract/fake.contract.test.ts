import { demoWorld, ROOT } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { toolContract } from "./toolContract";

toolContract(() => {
    const world = demoWorld();
    const { accountid, name } = world.tables.account!.rows[0]!;
    return Promise.resolve({
        ...createFakeHost(world),
        folder: ROOT,
        assembly: "Contoso.Sales",
        assemblyOfSteps: "Contoso.Sales",
        account: { id: String(accountid), name: String(name) },
    });
});
