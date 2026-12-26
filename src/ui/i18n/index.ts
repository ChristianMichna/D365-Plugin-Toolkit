/** The languages of the tool. A new one is a file like `de.ts` and a line here; the compiler lists what is missing. */
import { createContext, use } from "react";
import { de } from "./de";
import { en, type Messages } from "./en";

export type { Messages } from "./en";

export const CATALOGS = { en: { name: "English", messages: en }, de: { name: "Deutsch", messages: de } } satisfies Record<
    string,
    { name: string; messages: Messages }
>;
export type Locale = keyof typeof CATALOGS;

export const isLocale = (value: unknown): value is Locale => typeof value === "string" && value in CATALOGS;

export const MessagesContext = createContext<Messages>(en);
export const useMessages = () => use(MessagesContext);
