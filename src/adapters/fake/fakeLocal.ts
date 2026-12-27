/** The program on the computer of the user (helper/Local) in memory. It goes through a recording of the demo, and stops where the real one would. */
import { messageOf } from "../../core/errors";
import type { HelperRequest } from "../../core/helper";
import type { StartLocalProgram } from "../../core/ports";
import type { RawRecording } from "../../core/recording";
import { pack, unpack } from "../../core/wire";
import type { FakeWorld } from "./demoWorld";

type Breakpoints = Array<{ file: string; line: number }>;
type RunRequest = Extract<HelperRequest, { do: "run" }>;

/** @param record Answers a run with its recording. */
export function createFakeLocal(world: FakeWorld, record: (request: RunRequest) => string) {
    let running = 0;
    let crash = () => {};
    const startLocal: StartLocalProgram = ({ environment, stopped, exited }) => {
        // Like PPTB, also while it still asks the user.
        const isTaken = running > 0;
        if (!isTaken) running++;
        let isOver = isTaken;
        const start = async () => {
            if (isTaken) throw new Error("Worker API: ALREADY_STARTED");
            await new Promise((resolve) => setTimeout(resolve, world.delayMs * 4));
            await world.consent().catch((error: unknown) => {
                exit();
                throw error;
            });
        };
        let breakpoints: Breakpoints = [];
        let resume: (how: string) => void = () => {};
        const exit = () => {
            if (isOver) return;
            isOver = true;
            running--;
            exited();
        };
        crash = exit;
        const ask = (what: string) =>
            environment({ request: pack({ helper: world.helper, do: what }) }).catch((error: unknown) => {
                // Of an error only the words reach another program.
                throw new Error(messageOf(error));
            });
        const run = async (request: RunRequest): Promise<{ recording: string }> => {
            await ask("context");
            const recording = JSON.parse(record(request)) as RawRecording;
            const name = request.className.slice(request.className.lastIndexOf(".") + 1);
            const methods = new Map<number, number>();
            let open: number[] = [];
            /** Those of the last stop, the innermost first. */
            let before: number[] = [];
            let how = "start";
            for (const [index, event] of recording.events.entries()) {
                if (event[0] === "e") {
                    methods.set(event[1], event[2]);
                    open = [event[1], ...open];
                }
                if (event[0] === "c") {
                    try {
                        await ask("calls");
                    } catch (error) {
                        // The real one also comes back with what it has until then.
                        const soFar = { ...recording, outputs: [], target: [], events: recording.events.slice(0, index) };
                        return { recording: pack({ ...soFar, error: { type: "PluginToolkit.RunEndedException", message: messageOf(error), at: -1 } }) };
                    }
                }
                if (event[0] !== "l") continue;
                const [, frame, line] = event;
                open = open.slice(open.indexOf(frame));
                const method = recording.methods[methods.get(frame) ?? -1];
                const isStep =
                    how === "into" ||
                    (how === "start" && !breakpoints.length && method?.name.startsWith(`${name}.`)) ||
                    (how === "over" && before.includes(frame)) ||
                    (how === "out" && before.slice(1).includes(frame));
                if (!isStep && !breakpoints.some((at) => at.file === method?.file && at.line === line)) continue;
                before = open;
                const soFar: RawRecording = { ...recording, error: null, outputs: [], target: [], events: recording.events.slice(0, index + 1) };
                const resumed = new Promise<string>((resolve) => (resume = resolve));
                stopped({ recording: pack(soFar), frames: open });
                how = await resumed;
                await new Promise((resolve) => setTimeout(resolve, world.delayMs / 5));
            }
            return { recording: pack(recording) };
        };
        return {
            ready: start(),
            request(_method, parameters) {
                const { request, breakpoints: first } = parameters as { request: string; breakpoints: Breakpoints };
                breakpoints = first;
                return run(unpack(request) as RunRequest);
            },
            notify(method, parameters) {
                if (method === "breakpoints") ({ breakpoints } = parameters as { breakpoints: Breakpoints });
                else resume((parameters as { how: string }).how);
                return Promise.resolve();
            },
            async stop() {
                await world.beforeStop();
                await new Promise((resolve) => setTimeout(resolve, world.delayMs / 5));
                exit();
            },
        };
    };
    return { startLocal, /** How many of them run. */ localPrograms: () => running, /** The code takes the last one down. */ crashLocal: () => crash() };
}
