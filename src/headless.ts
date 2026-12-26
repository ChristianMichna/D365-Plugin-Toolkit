/**
 * The entry for AI agents (agents.headlessEntry in pptb.config.json, built to dist/headless.cjs). PPTB calls `invokeHeadless` without
 * a window, with the objects of the host on globalThis for the connection the agent has named. PPTB loads this file once, so the runs
 * stay readable until it closes.
 */
import { createDisk } from "./adapters/node/disk";
import { createPptbDataverseActions, createPptbDataverseClient, pptbEnvironment } from "./adapters/pptb/pptbHost";
import { QUERY_LIMIT_MS, RUN_LIMIT_MS, within } from "./app/within";
import { createAgentTool, type AgentAnswer, type AgentHost } from "./core/agent/agentTool";

/** What PPTB hands over besides the input. The token of the caller is deliberately not used. */
interface HeadlessContext {
    updateProgress: (percent: number, message: string) => void;
    logger: { info: (message: string) => void };
}

function connect(): AgentHost {
    const { dataverseAPI, toolboxAPI } = globalThis as { dataverseAPI?: DataverseAPI.API; toolboxAPI?: ToolBoxAPI.API };
    if (!dataverseAPI || !toolboxAPI) throw new Error("There is no connection. Choose one in Power Platform ToolBox first.");
    const client = createPptbDataverseClient(dataverseAPI);
    const actions = createPptbDataverseActions(dataverseAPI);
    return {
        client: { getJson: (url) => within(QUERY_LIMIT_MS, client.getJson(url)) },
        actions: { ...actions, execute: (name, parameters) => within(RUN_LIMIT_MS, actions.execute(name, parameters)) },
        openFolder: createDisk,
        loadEnvironment: () => within(QUERY_LIMIT_MS, pptbEnvironment(toolboxAPI.connections)),
    };
}

const tool = createAgentTool();

export async function invokeHeadless(input: unknown, { updateProgress, logger }: HeadlessContext): Promise<AgentAnswer> {
    // Only a known name goes into the log, nothing else the caller has written.
    const action = tool.actionIn(input) ?? "(unknown)";
    logger.info(`Plugin Toolkit: ${action}`);
    updateProgress(10, "Asking Dataverse");
    const answer = await tool.call(input, connect);
    logger.info(`Plugin Toolkit: ${action} ended with ${answer.status}`);
    updateProgress(100, answer.status);
    return answer;
}
