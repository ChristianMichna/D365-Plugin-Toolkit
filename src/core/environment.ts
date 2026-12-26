import type { Environment } from "./ports";

/** What the user has called it in PPTB decides. */
export const isDev = ({ stage }: Environment): boolean => stage.toLowerCase() === "dev";
