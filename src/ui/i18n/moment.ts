import type { DateBehavior } from "../../core/customApis";

/** A date from Dataverse for the eyes of the user. Without a behavior it is a moment, which the time zone of the user decides about. */
export const shownMoment = (locale: string, iso: string, behavior?: DateBehavior): string =>
    new Date(iso).toLocaleString(locale, {
        dateStyle: "medium",
        ...(behavior !== "DateOnly" && { timeStyle: "short" }),
        ...(behavior && { timeZone: "UTC" }),
    });

/** To the second, because runs and builds can follow each other within a minute. With the date when it was not today. */
export const exactTime = (locale: string, at: number): string => {
    const moment = new Date(at);
    return moment.toDateString() === new Date().toDateString() ? moment.toLocaleTimeString(locale) : moment.toLocaleString(locale);
};
