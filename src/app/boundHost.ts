/**
 * PPTB lets the user give the open window another connection at any time, or call the one it has "Production". What was
 * asked for one environment must never change another one.
 */
import { ProblemError } from "../core/errors";
import type { Environment } from "../core/ports";
import type { WorkspaceHost } from "./workspaceStore";

/** The host for the environment that is there when it is loaded. It asks and changes nothing in any other one, and says so once PPTB tells of it. */
export function bindToEnvironment(host: WorkspaceHost): WorkspaceHost {
    let bound: Environment | null = null;
    const isThere = async () => JSON.stringify(await host.loadEnvironment()) === JSON.stringify(bound);
    const check = async () => {
        if (!(await isThere())) throw new ProblemError("moved", "The window has another connection now.");
    };
    return {
        ...host,
        loadEnvironment: async () => (bound = await host.loadEnvironment()),
        // PPTB also tells of new tokens and of other connections.
        onConnectionChange: (listener) => host.onConnectionChange(() => void isThere().then((isSame) => !isSame && listener(), listener)),
        client: {
            async getJson(url) {
                await check();
                return host.client.getJson(url);
            },
        },
        startLocal: async (listeners) => {
            await check();
            return host.startLocal(listeners);
        },
        actions: {
            execute: async (...call) => {
                await check();
                return host.actions.execute(...call);
            },
            update: async (...call) => {
                await check();
                return host.actions.update(...call);
            },
            remove: async (...call) => {
                await check();
                return host.actions.remove(...call);
            },
        },
    };
}
