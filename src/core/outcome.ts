/** What came of a run, in a way that two runs with other builds can be compared by it. */
import { createdBy, GUID, naming } from "./compare";
import { isSameText } from "./matching";
import type { Recording } from "./recording";

/** Something that came of a run. */
export interface Fact {
    name: string;
    type: string | null;
    /** Null for a column that was removed. */
    text: string | null;
}

/** What a run comes to. Ids of new records and dates are other ones in every run, so names stand for them. */
export interface Outcome {
    /** What Dataverse would show, or null without an error. */
    error: string | null;
    /** The outputs, and the columns of the Target a step has changed. */
    values: Fact[];
    /** Calls that do more than read, such as "Create task", each with its request. */
    calls: Fact[];
}

const ANY_DATE = "<date>";
/** The way the helper writes them, and the one of ISO 8601. */
const DATE = /(?<![\w-])\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?)?(?:Z| UTC|[+-]\d\d:\d\d)?(?![\w-])/g;

const CREATED = /<new record(?:: (.*?))?>/g;

/** Turns the names that stand for ids and dates into words. @param record For what a new record was created with, if that is known. */
export const inWords = (text: string, record: (what: string | undefined) => string, date: string): string =>
    text.replace(CREATED, (_, what?: string) => record(what)).replaceAll(ANY_DATE, date);

/** Names every record a run has created after its table and the first text it was created with, so that a link to another one of them shows. */
function nameRecords({ calls, newId }: Recording) {
    const names = new Map(newId ? [[newId.toLowerCase(), "<new record>"]] : []);
    for (const call of calls) {
        const text = /"(.*?)"/.exec(call.request)?.[1]?.replace(GUID, "");
        const ids = createdBy(call);
        ids.forEach((id, index) => {
            const what = [call.table, text && `"${text}"`, ids.length > 1 && index + 1].filter(Boolean).join(" ");
            names.set(id.toLowerCase(), `<new record: ${what}>`);
        });
    }
    return naming(names);
}

export function outcomeOf(recording: Recording): Outcome {
    const { crash, outputs, target, calls } = recording;
    const named = nameRecords(recording);
    const plain = (text: string) => named(text).replace(DATE, ANY_DATE);
    // Dataverse takes back what the run has written, and the caller gets nothing but the error.
    if (crash) return { error: plain(crash.message), values: [], calls: [] };
    return {
        error: null,
        values: [...outputs, ...target].map(({ name, type, text }) => ({ name, type, text: text === null ? null : plain(text) })),
        calls: calls
            .filter(({ message, error }) => !error && !/^(?:Retrieve|WhoAmI)/.test(message))
            .map(({ message, table, request, answer }) => {
                // An Upsert says only there whether it has found a record.
                const isNew = message === "Upsert" ? /RecordCreated: \w+/.exec(answer ?? "")?.[0] : undefined;
                return { name: [message, table].filter(Boolean).join(" "), type: null, text: plain([request, isNew].filter(Boolean).join("\n")) };
            }),
    };
}

/** What the recorder leaves out (ValueText.cs): the end of long texts and lists, the values of a record or list deep inside, and alternate keys. */
function lacksSomething({ name, text }: Fact): boolean {
    const lines = text?.split("\n") ?? [];
    const depth = (line = "") => line.search(/\S|$/);
    const isEmptied = (line: string, index: number) => /\[[1-9]\d*\]$/.test(line) && depth(lines[index + 1]) <= depth(line);
    /** A record without an id. For a Create that is nothing special. */
    const isKeyed = /^(?:Update|Upsert|Delete)/.test(name) && lines.some((line) => /^(?:Target: | *)\w+$/.test(line));
    return (
        isKeyed ||
        /^Execute(?:Multiple|Transaction)/.test(name) ||
        lines.some(
            (line, index) =>
                line.includes("…") || line.includes(" 00000000-0000-0000-0000-000000000000") || /^ {6,}\w+(?: \S+-\S+)?$/.test(line) || isEmptied(line, index),
        )
    );
}

/** Whether the code has written something that the recording is known to lack. Records that are saved along with another one do not show at all. */
export const isIncomplete = ({ values, calls }: Outcome): boolean => [...values, ...calls].some(lacksSomething);

/** Something that did not come out as expected. Null on the side that does not have it. */
export interface Difference {
    kind: "error" | "value" | "call";
    expected: Fact | null;
    got: Fact | null;
}

const isSame = (one: Fact, other: Fact) => one.name === other.name && one.type === other.type && isSameText(one.text, other.text);

/** @param expected Null when there only has to be no error. */
export function differencesOf(expected: Outcome | null, outcome: Outcome): Difference[] {
    const errorIn = ({ error }: Outcome): Fact[] => (error === null ? [] : [{ name: "", type: null, text: error }]);
    /** Those that are the same belong together, and of the others those with the same name. */
    const compare = (kind: Difference["kind"], wanted: Fact[], all: Fact[]): Difference[] => {
        const got = [...all];
        const take = (matches: (fact: Fact) => boolean): Fact | null => {
            const index = got.findIndex(matches);
            return index < 0 ? null : (got.splice(index, 1)[0] ?? null);
        };
        const open = wanted.filter((fact) => !take((each) => isSame(fact, each)));
        const changed = open.map((fact): Difference => ({ kind, expected: fact, got: take(({ name }) => name === fact.name) }));
        return [...changed, ...got.map((fact): Difference => ({ kind, expected: null, got: fact }))];
    };
    const errors = compare("error", expected ? errorIn(expected) : [], errorIn(outcome));
    // After an error nothing else can be there.
    if (errors.length || !expected) return errors;
    return [...compare("value", expected.values, outcome.values), ...compare("call", expected.calls, outcome.calls)];
}
