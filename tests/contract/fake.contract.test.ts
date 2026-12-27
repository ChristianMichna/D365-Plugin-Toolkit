import { click, demoWorld, ROOT, step } from "../../src/adapters/fake/demoWorld";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { STAGES } from "../../src/core/steps";
import { toolContract } from "./toolContract";

toolContract(() => {
    const world = Object.assign(demoWorld(), { logsAfterMs: 10 });
    const { accountid, name } = world.tables.account!.rows[0]!;
    const register = (id: string, message: string, table: string, stage: keyof typeof STAGES, error: string | null, isAsync = false) => {
        const registered = step(id, message, table, STAGES[stage]);
        world.steps.push(registered);
        const change = () => {
            click(world, registered.sdkmessageprocessingstepid, error, { isAsync });
            return error === null ? Promise.resolve() : Promise.reject(new Error(error));
        };
        return Promise.resolve({ id: registered.sdkmessageprocessingstepid, click: change });
    };
    return Promise.resolve({
        ...createFakeHost(world),
        folder: ROOT,
        assembly: "Contoso.Sales",
        assemblyOfSteps: "Contoso.Sales",
        account: { id: String(accountid), name: String(name) },
        refusingStep: (message, stage, table) => register(table ? "f1" : "f0", message, table ?? "account", stage, "No."),
        quietStep: (isAsync) => register("f2", "Update", "account", isAsync ? "PostOperation" : "PreOperation", null, isAsync),
    });
});
