/** Starts the program of `helper/Local` the way PPTB does, for tests against a real environment. Build it first: `dotnet build -c Release helper/Local`. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from "vscode-jsonrpc/node";
import type { StartLocalProgram } from "../../src/core/ports";

const PROGRAM = fileURLToPath(new URL("../../helper/Local/bin/Release/net8.0/D365PluginToolkit.Local.dll", import.meta.url));

export const startLocalProgram: StartLocalProgram = ({ environment, stopped, exited }) => {
    const program = spawn("dotnet", [PROGRAM], { stdio: ["pipe", "pipe", "inherit"] });
    const gone = once(program, "exit").then(exited);
    const connection = createMessageConnection(new StreamMessageReader(program.stdout), new StreamMessageWriter(program.stdin));
    connection.onRequest("environment", environment);
    connection.onNotification("stopped", stopped);
    connection.listen();
    return {
        ready: connection.sendRequest("platform/initialize", {}).then(() => {}),
        request: (method, parameters) => connection.sendRequest(method, parameters),
        notify: (method, parameters) => connection.sendNotification(method, parameters),
        async stop() {
            connection.dispose();
            program.kill();
            await gone;
        },
    };
};
