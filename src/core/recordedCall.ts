/** A call of a plug-in as Dataverse writes it down, and the helper too: numbered fields (Protocol Buffers), see helper/Helper/RealCall.cs. */
import { ProblemError } from "./errors";

/** The ones that say which call it is. */
const MODE = 1;
const SAVE = 5;
const RECORD = 9;
const OPERATION = 12;
const INPUTS = 17;
const REQUEST = 19;
const TABLE = 20;
const MESSAGE = 21;
const DEPTH = 22;
/** What other plug-ins can change before it is the turn of the step: shared variables, outputs and inputs. Only the helper can read them. */
const CHANGING = [15, 16, INPUTS];
const ASYNCHRONOUS = 1;

/** Short, and other for other texts. */
const digestOf = (text: string): string => {
    let digest = 0;
    for (let at = 0; at < text.length; at++) digest = (Math.imul(digest, 31) + text.charCodeAt(at)) | 0;
    return digest.toString(36);
};

function fieldsOf(recorded: string) {
    const bytes = atob(recorded);
    const numbers = new Map<number, number>();
    const texts = new Map<number, string>();
    let at = 0;
    const readNumber = (): number => {
        for (let number = 0, factor = 1; at < bytes.length; factor *= 128) {
            const part = bytes.charCodeAt(at++);
            number += (part % 128) * factor;
            if (part < 128) return number;
        }
        throw new ProblemError("incomplete", "The recording of a call ends too early.");
    };
    while (at < bytes.length) {
        const key = readNumber();
        const field = Math.floor(key / 8);
        const number = readNumber();
        // The other kind is a number itself.
        if (key % 8 === 2) texts.set(field, bytes.slice(at, (at += number)));
        else numbers.set(field, number);
    }
    return { numbers, texts };
}

/** Whether two recordings of one call hold the same values. */
export function hasSameValues(recorded: string, other: string): boolean {
    if (recorded === other) return true;
    const [one, two] = [fieldsOf(recorded).texts, fieldsOf(other).texts];
    return CHANGING.every((field) => one.get(field) === two.get(field));
}

export function readCall(recorded: string) {
    const { numbers, texts } = fieldsOf(recorded);
    const table = texts.get(TABLE);
    const save = texts.get(SAVE) ?? "";
    const depth = numbers.get(DEPTH) ?? 1;
    // Every asynchronous step has a system job of its own, the one of the helper too. Nothing changes its inputs any more.
    const operation = numbers.get(MODE) === ASYNCHRONOUS ? [texts.get(REQUEST), digestOf(texts.get(INPUTS) ?? "")] : [texts.get(OPERATION)];
    return {
        /** The same wherever the call is written down. */
        id: [save, depth, texts.get(RECORD), ...operation].join(" "),
        save,
        depth,
        message: texts.get(MESSAGE) ?? "",
        table: table && table !== "none" ? table : null,
    };
}
