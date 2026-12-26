import { messageOf, ProblemError, type Problem } from "../core/errors";
import { within } from "./within";

export type Failure = { reason: Problem | "error"; message: string };

export type Loadable<T> = { status: "idle" } | { status: "loading" } | { status: "ready"; value: T } | ({ status: "failed" } & Failure);

export const failureOf = (error: unknown): { status: "failed" } & Failure => ({
    status: "failed",
    reason: error instanceof ProblemError ? error.problem : "error",
    message: messageOf(error),
});

/** What a piece of work leads to. It never rejects. */
export const loaded = <T>(limitMs: number, work: Promise<T>): Promise<Loadable<T>> =>
    within(limitMs, work).then((value) => ({ status: "ready" as const, value }), failureOf);
