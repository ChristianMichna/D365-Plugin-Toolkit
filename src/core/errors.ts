/** What the tool itself finds wrong. The window explains it in the user's language; the message holds the technical details. */
export type Problem =
    | "timeLimit"
    | "incomplete"
    | "busy"
    | "switching"
    | "moved"
    | "noBuild"
    | "noTable"
    | "noStep"
    | "managed"
    | "endedElsewhere"
    | "unsettled"
    | "noRuntime"
    | "notApproved"
    | "noDownload"
    | "noSdk"
    | "programEnded"
    | "notEnded";

export class ProblemError extends Error {
    constructor(
        readonly problem: Problem,
        message: string,
    ) {
        super(message);
    }
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
