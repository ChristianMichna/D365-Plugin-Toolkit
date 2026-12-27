/** A run on the computer of the user that stops at breakpoints (helper/Local). The window passes its calls on to the helper in the environment. */
import { join, readFile, type KnownBuild } from "./build";
import type { RealCall } from "./capture";
import { messageOf, ProblemError } from "./errors";
import { sendToHelper, type Input } from "./helper";
import type { DataverseActions, FileReader, LocalProgram, StartLocalProgram } from "./ports";
import { readRecording, type RawRecording, type Recording } from "./recording";
import { requestFor, type Target } from "./run";
import { unpack } from "./wire";

export interface Breakpoint {
    file: string;
    line: number;
}

const plain = (path: string) => path.replaceAll("\\", "/").toLowerCase();

/** The PDB keeps the path the way it was typed at the build, such as `c:\source` for what the disk calls `C:\Source`. */
export const isSameFile = (one: string, other: string): boolean => plain(one) === plain(other);

/** The breakpoints with their files the way the build calls them, because the program compares them letter by letter. */
export const asBuilt = (breakpoints: Breakpoint[], { stoppable }: Recording): Breakpoint[] =>
    breakpoints.map((breakpoint) => {
        const file = [...stoppable.keys()].find((path) => isSameFile(path, breakpoint.file));
        return file === undefined || file === breakpoint.file ? breakpoint : { ...breakpoint, file };
    });

/** How a run goes on: to the next breakpoint, or to the next line anywhere, in the same method, or in the one that has called it. */
export type Resume = "continue" | "into" | "over" | "out";

/** A run that waits. */
export interface Stop {
    recording: Recording;
    /** The calls of methods that are open, the innermost first. */
    open: OpenCall[];
}

interface OpenCall {
    frame: number;
    /** The step it is in. That of the first one is next, the others wait for the one before. */
    step: number;
}

export interface DebugSession {
    /** The whole recording, once the code has come to its end. Rejects when the run is ended before. */
    done: Promise<Recording>;
    resume: (how: Resume) => void;
    stopAt: (breakpoints: Breakpoint[]) => void;
    /** Resolves when the program is gone. Can be called again when that failed. */
    end: () => Promise<void>;
}

/** Those of Microsoft may not be given away, so the program takes the ones next to the build. */
const SDK = ["Microsoft.Xrm.Sdk.dll", "Microsoft.Crm.Sdk.Proxy.dll"];

async function readSdk(files: FileReader, { folder }: KnownBuild): Promise<string[]> {
    const beside = await files.list(folder);
    return Promise.all(
        SDK.map((wanted) => {
            const found = beside.find(({ name }) => name.toLowerCase() === wanted.toLowerCase());
            if (!found) throw new ProblemError("noSdk", `${wanted}, ${folder}`);
            return readFile(files, join(folder, found.name));
        }),
    );
}

function readStop({ recording: packed, frames }: { recording: string; frames: number[] }): Stop {
    const recording = readRecording(unpack(packed) as RawRecording);
    const open = frames.map((frame) => ({ frame, step: recording.steps.findLastIndex((step) => step.frame === frame) }));
    return { recording, open: open.filter(({ step }) => step >= 0) };
}

interface Listeners {
    /** The code runs. */
    onStart: () => void;
    onStop: (stop: Stop) => void;
}

export function startDebugging(
    { files, actions, startLocal }: { files: FileReader; actions: DataverseActions; startLocal: StartLocalProgram },
    order: { build: KnownBuild; target: Target; inputs: Input[]; call?: RealCall | null },
    breakpoints: Breakpoint[],
    { onStart, onStop }: Listeners,
): DebugSession {
    let program: LocalProgram | undefined;
    let isEnded = false;
    let isRunning = false;
    const tell = (method: string, parameters: object) => void program?.notify(method, parameters).catch(() => {});
    const run = async (): Promise<Recording> => {
        const [request, sdk] = await Promise.all([requestFor(files, { ...order, keep: false }), readSdk(files, order.build)]);
        const checkIsWanted = () => {
            if (isEnded) throw new Error("The run was ended before it began.");
        };
        checkIsWanted();
        return new Promise((resolve, reject) => {
            const started = startLocal({
                environment({ request }) {
                    const answer = sendToHelper(actions, request);
                    // The program only passes on the words, so what the tool knows about an error would be lost. After any other it still brings its recording.
                    answer.catch((error: unknown) => {
                        if (error instanceof ProblemError) reject(error);
                    });
                    return answer.then((answer) => ({ answer }));
                },
                stopped: (at) => void Promise.resolve(at).then(readStop).then(onStop).catch(reject),
                // PPTB also says so when it could not even start it. Then `ready` knows why.
                exited: () => void started.ready.then(() => reject(new ProblemError("programEnded", "The program on the computer has ended.")), reject),
            });
            program = started;
            const goThrough = async () => {
                await started.ready;
                // The user can have ended it while PPTB still asked. Then the code must not begin.
                checkIsWanted();
                const answer = started.request("start", { request, sdk, breakpoints });
                isRunning = true;
                onStart();
                const { recording } = (await answer) as { recording: string };
                return readRecording(unpack(recording) as RawRecording);
            };
            goThrough().then(resolve, reject);
        });
    };
    return {
        done: run(),
        resume: (how) => tell("resume", { how }),
        stopAt(changed) {
            breakpoints = changed;
            if (isRunning) tell("breakpoints", { breakpoints });
        },
        async end() {
            isEnded = true;
            await program?.stop().catch((error: unknown) => {
                throw new ProblemError("notEnded", messageOf(error));
            });
        },
    };
}
