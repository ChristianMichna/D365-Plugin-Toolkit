import { click, demoWorld, ROOT, step } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { STAGES } from "../../src/core/steps";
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
        refusingStep(message, stage, table) {
            const registered = step(table ? "f1" : "f0", message, table ?? "account", STAGES[stage]);
            const id = registered.sdkmessageprocessingstepid;
            world.steps.push(registered);
            const refused = () => {
                click(world, id, "No.");
                return Promise.reject(new Error("No."));
            };
            return Promise.resolve({ id, click: refused });
        },
    });
});
