import { expect, test } from "vitest";
import approveCrash from "../../src/adapters/fake/demo/approveCrash.json?raw";
import approve from "../../src/adapters/fake/demo/approve.json?raw";
import { changedLines, compareRuns, type ComparedRun } from "../../src/core/compare";
import { readRecording, type RawRecording } from "../../src/core/recording";

const FILE = "Loop.cs";

interface Told {
    /** The lines in the order they ran, each with what it has set. */
    steps: Array<[line: number, set?: Record<string, string>]>;
    code: string[];
    isNewer?: boolean;
    builtAt?: number;
    /** Entries that stand before the step with this number. */
    before?: Record<number, RawRecording["events"]>;
    fails?: boolean;
}

/** A run of one method, told by its lines. */
function run({ steps, code, isNewer = false, builtAt = 0, before = {}, fails = false }: Told): ComparedRun {
    const events: RawRecording["events"] = [["e", 1, 0]];
    steps.forEach(([line, set = {}], number) => {
        events.push(...(before[number] ?? []), ["l", 1, line, number]);
        for (const [name, text] of Object.entries(set)) events.push(["v", 1, name, "int", text]);
    });
    if (fails) events.push(["x", 1, "System.Exception", "No."]);
    const error = fails ? { type: "System.Exception", message: "No.", at: events.length - 1 } : null;
    const recording = readRecording({ durationMs: 1, outputs: [], target: [], error, methods: [{ name: "Loop.Run", file: FILE }], events });
    return { recording, sources: { [FILE]: { lines: code, isNewer } }, builtAt };
}

const CODE = ["{", "var sum = 0;", "foreach (var each in all)", "sum += each;", "return sum;", "}"];

test("finds where the same code goes another way, because of another record", () => {
    const of = (raw: string): ComparedRun => ({ recording: readRecording(JSON.parse(raw) as RawRecording), sources: {}, builtAt: 0 });
    const [crash, approved] = [of(approveCrash), of(approve)];
    const { parting, values, unknownFiles } = compareRuns(crash, approved);
    // The line that fails in one of them. That its value differs has been known since line 14.
    expect(parting).toEqual({ before: crash.recording.crash?.origin.step, after: crash.recording.crash?.origin.step });
    expect(crash.recording.steps[parting!.before]?.line).toBe(16);
    expect(values[0]).toMatchObject({ name: "deal" });
    expect(values).toContainEqual(expect.objectContaining({ name: "value", was: "null", is: "80000" }));
    // It is the same build.
    expect(unknownFiles).toEqual([]);
});

test("two runs of the same code with the same values do not part", () => {
    const steps: Told["steps"] = [[2, { sum: "0" }], [3], [4, { sum: "1" }], [3], [5]];
    expect(compareRuns(run({ steps, code: CODE }), run({ steps, code: CODE }))).toEqual({
        changes: [],
        parting: null,
        values: [],
        unknownFiles: [],
        until: null,
    });
});

test("a loop that runs once more parts after its last common round", () => {
    const before = run({ steps: [[2], [3], [4], [3], [5]], code: CODE });
    const after = run({ steps: [[2], [3], [4], [3], [4], [3], [5]], code: CODE });
    expect(compareRuns(before, after).parting).toEqual({ before: 3, after: 3 });
    expect(compareRuns(after, before).parting).toEqual({ before: 3, after: 3 });
});

test("lines that were put in before do not count as another way", () => {
    const longer = ["using System;", "", ...CODE.slice(0, 2), "trace.Trace(sum);", ...CODE.slice(2)];
    const before = run({ steps: [[2], [3], [4], [3], [5]], code: CODE });
    const after = run({ steps: [[4], [5], [6], [7], [6], [8]], code: longer, builtAt: 1 });
    const { changes, parting } = compareRuns(before, after);
    expect(parting).toBeNull();
    expect(changes).toEqual([
        {
            file: FILE,
            lines: [
                { before: null, after: 1, text: "using System;" },
                { before: null, after: 2, text: "" },
                { before: null, after: 5, text: "trace.Trace(sum);" },
            ],
        },
    ]);
});

test("a corrected line parts them where it leads elsewhere", () => {
    const guarded = CODE.with(2, "if (all == null) return 0; foreach (var each in all)");
    const before = run({ steps: [[2], [3]], code: CODE, fails: true });
    const after = run({ steps: [[2], [3], [6]], code: guarded, builtAt: 1 });
    expect(compareRuns(before, after)).toMatchObject({
        parting: { before: 1, after: 1 },
        changes: [
            {
                lines: [
                    { before: 3, after: null, text: CODE[2] },
                    { before: null, after: 3, text: guarded[2] },
                ],
            },
        ],
    });
});

test("the id of a record the code has created is no other value", () => {
    const created = (id: string, name: string) =>
        run({
            steps: [
                [2, { id }],
                [5, { name }],
            ],
            code: CODE,
            before: { 1: [["c", 1, "Create", "task", "", id, null, 1, 1]] },
        });
    const [one, other] = ["c0a80001-0000-4000-8000-000000000000", "c0a80002-0000-4000-8000-000000000000"];
    expect(compareRuns(created(one, "a"), created(other, "a")).values).toEqual([]);
    expect(compareRuns(created(one, "a"), created(other, "b")).values).toEqual([{ before: 1, after: 1, name: "name", was: "a", is: "b" }]);
});

test("says so when it can only compare the start, or not the code", () => {
    const steps: Told["steps"] = [[2], [3], [4], [3], [5]];
    const long = run({ steps, code: CODE, before: { 3: [["skip", 5000]] } });
    expect(compareRuns(long, run({ steps, code: CODE }))).toMatchObject({ parting: null, until: 3 });
    // What differs before the gap is known all the same.
    expect(compareRuns(long, run({ steps: [[2], [5]], code: CODE }))).toMatchObject({ parting: { before: 0, after: 0 }, until: null });
    const changed = run({ steps, code: CODE, isNewer: true, builtAt: 1 });
    expect(compareRuns(run({ steps, code: CODE }), changed)).toMatchObject({ changes: [], unknownFiles: [FILE] });
});

test("the lines of a change lead from one text to the other", () => {
    const texts = ["", "a", "a b", "b a", "a a b", "b c a b", "c a b a c", "a b c d e f", "f e d c b a"].map((text) => text.split(" "));
    for (const before of texts) {
        for (const after of texts) {
            const lines = changedLines(before, after);
            const removed = new Set(lines.map((line) => line.before));
            const added = new Set(lines.map((line) => line.after));
            const kept = (all: string[], without: Set<number | null>) => all.filter((_, index) => !without.has(index + 1));
            expect(kept(before, removed)).toEqual(kept(after, added));
        }
    }
    // As few as possible.
    expect(changedLines(["a", "b", "c", "d"], ["a", "c", "d", "e"])).toHaveLength(2);
});
