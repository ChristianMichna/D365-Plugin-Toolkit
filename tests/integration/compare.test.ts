import { expect, test } from "vitest";
import approveCrash from "../../src/adapters/fake/demo/approveCrash.json?raw";
import approve from "../../src/adapters/fake/demo/approve.json?raw";
import { compareRuns, type ComparedRun } from "../../src/core/compare";
import { compareTexts } from "../../src/core/matching";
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
    return { recording, sources: { [FILE]: { lines: code, isNewer } }, builtAt, root: "" };
}

const CODE = ["{", "var sum = 0;", "foreach (var each in all)", "sum += each;", "return sum;", "}"];

test("finds where the same code goes another way, because of another record", () => {
    const of = (raw: string): ComparedRun => ({ recording: readRecording(JSON.parse(raw) as RawRecording), sources: {}, builtAt: 0, root: "" });
    const [crash, approved] = [of(approveCrash), of(approve)];
    const { parting, values, unknownFiles } = compareRuns(crash, approved);
    // The line that fails in one of them. That its value differs has been known since line 14.
    const step = crash.recording.crash?.origin.step;
    expect(parting).toEqual({ before: { step, thrown: 0 }, after: { step, thrown: null } });
    expect(crash.recording.steps[step!]?.line).toBe(16);
    expect(values[0]).toMatchObject({ name: "deal" });
    expect(values).toContainEqual(expect.objectContaining({ name: "value", was: "null", is: "80000" }));
    // It is the same build.
    expect(unknownFiles).toEqual([]);
});

test("two runs of the same code with the same values do not part", () => {
    const steps: Told["steps"] = [[2, { sum: "0" }], [3], [4, { sum: "1" }], [3], [5]];
    expect(compareRuns(run({ steps, code: CODE }), run({ steps, code: CODE }))).toMatchObject({
        changes: [],
        parting: null,
        passed: { before: 0, after: 0 },
        values: [],
        unknownFiles: [],
        until: null,
    });
});

test("a loop that runs once more parts after its last common round", () => {
    const before = run({ steps: [[2], [3], [4], [3], [5]], code: CODE });
    const after = run({ steps: [[2], [3], [4], [3], [4], [3], [5]], code: CODE });
    expect(compareRuns(before, after).parting).toEqual({ before: { step: 3, thrown: null }, after: { step: 3, thrown: null } });
    expect(compareRuns(after, before).parting).toEqual({ before: { step: 3, thrown: null }, after: { step: 3, thrown: null } });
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
        parting: { before: { step: 1, thrown: 0 }, after: { step: 1, thrown: null } },
        passed: { before: 1, after: 1 },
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
            steps: [[2, { id }], [5, { name }], [6]],
            code: CODE,
            before: { 1: [["c", 1, "Create", "task", "", id, null, 1, 1]] },
        });
    const [one, other] = ["c0a80001-0000-4000-8000-000000000000", "c0a80002-0000-4000-8000-000000000000"];
    expect(compareRuns(created(one, "a"), created(other, "a")).values).toEqual([]);
    expect(compareRuns(created(one, "a"), created(other, "b")).values).toEqual([
        { before: 1, after: 1, method: "Loop.Run", name: "name", was: "a", is: "b", types: null },
    ]);
});

/** A run told by its events, for more than one method. */
function recorded(events: RawRecording["events"], { code = CODE, builtAt = 0, root = "", file = FILE } = {}): ComparedRun {
    const methods = ["Loop.Run", "Loop.Next"].map((name) => ({ name, file }));
    const at = events.length - 1;
    const [kind, , type, message] = events[at]!;
    const error = kind === "x" ? { type, message, at } : null;
    const recording = readRecording({ durationMs: 1, outputs: [], target: [], error, methods, events });
    return { recording, sources: { [file]: { lines: code, isNewer: false } }, builtAt, root };
}

const line = (frame: number, number: number): RawRecording["events"][number] => ["l", frame, number, 0];
const value = (frame: number, name: string, text: string): RawRecording["events"][number] => ["v", frame, name, "int", text];

test("runs that differ from the first step on part before it", () => {
    const { parting } = compareRuns(run({ steps: [[2], [3]], code: CODE }), run({ steps: [[5], [6]], code: CODE }));
    expect(parting).toEqual({ before: { step: null, thrown: null }, after: { step: null, thrown: null } });
});

test("finds a value that only one of the runs has changed, and what a method was called with", () => {
    const of = (amount: string, sum?: string) =>
        recorded([["e", 1, 0], value(1, "amount", amount), line(1, 2), value(1, "sum", "0"), line(1, 4), ...(sum ? [value(1, "sum", sum)] : []), line(1, 5)]);
    expect(compareRuns(of("1"), of("1", "500")).values).toEqual([{ before: 1, after: 1, method: "Loop.Run", name: "sum", was: "0", is: "500", types: null }]);
    expect(compareRuns(of("1"), of("999")).values).toEqual([{ before: 0, after: 0, method: "Loop.Run", name: "amount", was: "1", is: "999", types: null }]);
});

test("finds what a corrected line has made of a value", () => {
    const corrected = CODE.with(1, "var sum = 10;");
    const { values, parting, passed } = compareRuns(
        run({ steps: [[1], [2, { sum: "0" }], [5]], code: CODE }),
        run({ steps: [[1], [2, { sum: "10" }], [5]], code: corrected, builtAt: 1 }),
    );
    expect({ parting, passed }).toEqual({ parting: null, passed: { before: 1, after: 1 } });
    expect(values).toEqual([{ before: 1, after: 1, method: "Loop.Run", name: "sum", was: "0", is: "10", types: null }]);
});

test("compares no values once one of the runs has stopped reading them", () => {
    const of = (...stop: RawRecording["events"]) =>
        recorded([["e", 1, 0], line(1, 2), value(1, "sum", "0"), line(1, 3), ...stop, ...(stop.length ? [] : [value(1, "sum", "1")]), line(1, 5)]);
    expect(compareRuns(of(["novalues"]), of()).values).toEqual([]);
});

test("runs part in the method that was called, not at its caller that fails later", () => {
    const start: RawRecording["events"] = [["e", 1, 0], line(1, 2), ["e", 2, 1], line(2, 3)];
    const failed = recorded([...start, line(2, 4), ["x", 1, "Fault", "No."]]);
    const passed = recorded([...start, line(2, 5), line(1, 6)]);
    expect(compareRuns(failed, passed).parting).toEqual({ before: { step: 1, thrown: null }, after: { step: 1, thrown: null } });
    // With the same way through the method it is the caller.
    const late = recorded([...start, line(2, 4), line(1, 6)]);
    expect(compareRuns(failed, late).parting).toEqual({ before: { step: 2, thrown: 0 }, after: { step: 2, thrown: null } });
});

test("another round of a recursion is another way", () => {
    const deep = recorded([["e", 1, 0], line(1, 2), ["e", 2, 0], line(2, 2), line(2, 5), line(1, 5)]);
    const deeper = recorded([["e", 1, 0], line(1, 2), ["e", 2, 0], line(2, 2), ["e", 3, 0], line(3, 5), line(2, 5)]);
    expect(compareRuns(deep, deeper).parting).toEqual({ before: { step: 1, thrown: null }, after: { step: 1, thrown: null } });
});

test("another error on a changed line is another way, and another message another value", () => {
    const broken = CODE.with(3, "sum += (int)each;");
    const of = (type: string, message: string, code: string[], builtAt: number) =>
        recorded([["e", 1, 0], line(1, 3), line(1, 4), ["x", 1, type, message]], { code, builtAt });
    const [missing, cast] = [of("NullReference", "a", CODE, 0), of("InvalidCast", "b", broken, 1)];
    expect(compareRuns(missing, cast).parting).toEqual({ before: { step: 1, thrown: 0 }, after: { step: 1, thrown: 0 } });
    expect(compareRuns(missing, of("NullReference", "c", CODE, 0))).toMatchObject({ parting: null, values: [{ name: "NullReference", was: "a", is: "c" }] });
});

test("the same error from another line is another way, also when that line is a changed one", () => {
    const code = ["Read();", "Cut(email);", "Write(domain);"];
    const next = code.toSpliced(2, 0, "Trim(company);");
    const failing = (lines: number[], code: string[], builtAt: number) =>
        recorded([["e", 1, 0], ...lines.map((each) => line(1, each)), ["x", 1, "NullReference", "No."]], { code, builtAt });
    const [first, second] = [failing([1, 2], code, 0), failing([1, 2, 3], next, 1)];
    expect(compareRuns(first, second).parting).toEqual({ before: { step: 1, thrown: 0 }, after: { step: 2, thrown: 0 } });
    expect(compareRuns(second, first).parting).toEqual({ before: { step: 2, thrown: 0 }, after: { step: 1, thrown: 0 } });
});

test("the same project in another folder is the same code, also beside the project", () => {
    const events: RawRecording["events"] = [["e", 1, 0], line(1, 2), line(1, 5)];
    for (const file of ["Sales\\Loop.cs", "Shared\\Loop.cs"]) {
        const [one, other] = [
            recorded(events, { root: "C:\\one\\Sales", file: `C:\\one\\${file}` }),
            recorded(events, { root: "C:\\two\\copy\\Sales", file: `C:\\two\\copy\\${file}`, code: CODE.with(3, "sum++;"), builtAt: 1 }),
        ];
        expect(compareRuns(one, other)).toMatchObject({ parting: null, unknownFiles: [], changes: [{ lines: [{ before: 4 }, { after: 4 }] }] });
    }
});

test("a file nobody can read has the same calls in two folders, and says nothing about its exceptions", () => {
    const of = (folder: string, message: string, builtAt: number) => {
        const events: RawRecording["events"] = [
            ["e", 1, 0],
            line(1, 2),
            ["c", 1, "Create", "task", "task", null, null, 0, 1],
            ["x", 1, "NullReference", message],
            line(1, 5),
        ];
        return { ...recorded(events, { root: `${folder}\\Sales`, file: `${folder}\\Shared\\Loop.cs`, builtAt }), sources: {} };
    };
    expect(compareRuns(of("C:\\one", "a", 0), of("C:\\two", "b", 1))).toMatchObject({ calls: [{ before: 0, after: 0 }], values: [], isByNumbers: true });
});

test("a long file with a change at both ends is compared in between", () => {
    const long = Array.from({ length: 2100 }, (_, index) => `line ${index};`);
    const changed = ["using X;", ...long.with(2090, "fixed;")];
    const before = run({ steps: [[10], [11], [10], [12]], code: long });
    const { changes, parting } = compareRuns(before, run({ steps: [[11], [12], [13]], code: changed, builtAt: 1 }));
    expect(changes[0]?.lines).toHaveLength(3);
    expect(parting).toEqual({ before: { step: 1, thrown: null }, after: { step: 1, thrown: null } });
});

test("does not hide a file that only one of the runs went through", () => {
    const other = recorded([["e", 1, 0], line(1, 2)], { file: "Other.cs", builtAt: 1 });
    expect(compareRuns(recorded([["e", 1, 0], line(1, 2)]), other).unknownFiles).toEqual([FILE, "Other.cs"]);
});

/** The numbers of all lines that begin so. */
const linesWith = (code: string[], ...starts: string[]) => starts.map((start) => code.findIndex((text) => text.startsWith(start)) + 1);

test("the brace of a block belongs to its block, whatever was put in above", () => {
    const old = ["void Run()", "{", "if (value > 10)", "{", "Approve();", "}", "Done();", "}"];
    const fresh = ["void Run()", "{", "if (value < 0)", "{", "Refuse();", "}", "if (value >= 10)", "{", "Approve();", "}", "Done(value);", "}"];
    const before = run({ steps: [3, 4, 5, 6, 7, 8].map((each) => [each]), code: old });
    const after = run({ steps: [3, 7, 8, 9, 10, 11, 12].map((each) => [each]), code: fresh, builtAt: 1 });
    expect(compareRuns(before, after).parting).toBeNull();
});

test("a closing brace does not part the runs, when the line before it has changed and a block follows", () => {
    // The last line of a method calls a new method below it.
    const old = ["int Limit()", "{", "return Number(1);", "}", "}"];
    const fresh = ["int Limit()", "{", "return Parse(1);", "}", "int Parse(int a)", "{", "return Number(a);", "}", "}"];
    const before = run({ steps: [[2], [3], [4]], code: old });
    const after = recorded([["e", 1, 0], line(1, 2), line(1, 3), ["e", 2, 1], line(2, 6), line(2, 7), line(2, 8), line(1, 4)], { code: fresh, builtAt: 1 });
    expect(compareRuns(before, after).parting).toBeNull();
    // What comes after it still counts.
    const guarded = ["if (value > 1)", "{", "value = 0;", "}", "if (value > 3)", "{", "Done();", "}", "End();"];
    const other = [...guarded.with(2, "value = 5;").slice(0, 4), "if (value < 0)", "{", "Refuse();", "}", ...guarded.slice(4)];
    const short = run({ steps: [[1], [2], [3, { value: "0" }], [4], [5], [9]], code: guarded });
    const long = run({ steps: [[1], [2], [3, { value: "5" }], [4], [5], [9], [10], [11], [12], [13]], code: other, builtAt: 1 });
    expect(compareRuns(short, long)).toMatchObject({ parting: { before: { step: 4 }, after: { step: 5 } }, values: [{ name: "value", was: "0", is: "5" }] });
});

test("the brace that opens a block tells which one a run went into, also when all in it has changed", () => {
    const code = ["if (value > limit)", "{", "Director();", "}", "else", "{", "Lead();", "}", "Done();"];
    const corrected = code.with(2, "Director(deal);").with(6, "Lead(deal);");
    const lead = run({ steps: [[1], [6], [7], [8], [9]], code });
    const director = run({ steps: [[1], [2], [3], [4], [9]], code: corrected, builtAt: 1 });
    const neither = run({ steps: [[1], [9]], code: corrected, builtAt: 1 });
    for (const other of [director, neither]) expect(compareRuns(lead, other).parting).toMatchObject({ before: { step: 0 }, after: { step: 0 } });
});

test("the same text of another type is another value", () => {
    const of = (type: string) => recorded([["e", 1, 0], line(1, 2), ["v", 1, "code", type, "5"], line(1, 5)]);
    expect(compareRuns(of("int"), of("OptionSetValue")).values).toMatchObject([{ name: "code", types: { before: "int", after: "OptionSetValue" } }]);
});

test("a call that has moved into a new file is still the same one", () => {
    const create = (frame: number): RawRecording["events"][number] => ["c", frame, "Create", "task", "task", null, null, 0, 1];
    const before = recorded([["e", 1, 0], line(1, 2), create(1), line(1, 5)], { code: CODE.with(1, "Create();") });
    const { recording, sources } = recorded([["e", 1, 0], line(1, 2), ["e", 2, 1], line(2, 1), create(2), line(1, 5)], { code: CODE.with(1, "New();") });
    recording.steps[1]!.file = "New.cs";
    const after = { recording, sources: { ...sources, "New.cs": { lines: ["Create();"], isNewer: false } }, builtAt: 1, root: "" };
    expect(compareRuns(before, after).calls).toEqual([{ before: 0, after: 0 }]);
});

test("the lines of a method stay together when others move around it", () => {
    const head = ["void Run(int a)", "{", "First();", "}"];
    const next = ["void Next()", "{", "Second();", "}"];
    const steps = (code: string[], ...calls: string[]) =>
        run({ steps: linesWith(code, ...calls).flatMap((each) => [[each - 1], [each], [each + 1]] as Told["steps"]), code, builtAt: code.length });
    const before = steps([...head, ...next, "int last;"], "First", "Second");
    const [changed, added] = [head.with(0, "void Run(int a, int b)"), ["void New()", "{", "Third();", "}"]];
    // A new method above one with another head, and two that have changed places.
    expect(compareRuns(before, steps([...added, ...changed, ...next, "long last;"], "First", "Second")).parting).toBeNull();
    expect(compareRuns(before, steps([...next, ...head, "", "int last;"], "First", "Second")).parting).toBeNull();
});

/** A run that creates tasks, each from a line, and then updates the last one. */
function creating(tasks: Array<[line: number, subject: string]>, code: string[], first: number): ComparedRun {
    const ids = tasks.map((_, index) => `c0a80001-0000-4000-8000-00000000000${first + index}`);
    const events = tasks.flatMap(([number, subject], index): RawRecording["events"] => [
        line(1, number),
        ["c", 1, "Create", "task", `task\n  subject: "${subject}"`, ids[index]!, null, 0, 1],
    ]);
    const end = code.indexOf("Update(last);") + 1;
    return recorded([["e", 1, 0], ...events, line(1, end), ["c", 1, "Update", "task", `task ${ids.at(-1)}`, null, null, 0, 1]], { code, builtAt: code.length });
}

test("a call that is gone or new does not make the others look like other ones", () => {
    const code = ["Create(log);", "Create(followUp);", "Update(last);"];
    const both = creating([[1, "Log"], [2, "Follow up"]], code, 1); // prettier-ignore
    const one = creating([[1, "Follow up"]], code.slice(1), 5);
    const less = compareRuns(both, one);
    expect(less.calls).toEqual([
        { before: 0, after: null },
        { before: 1, after: 0 },
        { before: 2, after: 1 },
    ]);
    const request = (each: ComparedRun, call: number) => each.recording.calls[call]!.request;
    // It is still the same task that is updated.
    expect(less.plain.before(request(both, 2))).toBe(less.plain.after(request(one, 1)));
    expect(compareRuns(one, both).calls[0]).toEqual({ before: null, after: 0 });
});

test("a loop that leaves out one record makes one call less", () => {
    const code = ["foreach (var each in all) Create(each);", "Update(last);"];
    const names = ["a", "b", "c", "d"];
    const of = (without: string, first: number) =>
        creating(
            names.flatMap((name) => (name === without ? [] : [[1, name]])),
            code,
            first,
        );
    expect(compareRuns(of("", 1), of("b", 5)).calls.filter(({ after }) => after === null)).toEqual([{ before: 1, after: null }]);
    // One that writes something else is still the same call.
    const other = creating([[1, "a"], [1, "x"], [1, "c"], [1, "d"]], code, 5); // prettier-ignore
    expect(compareRuns(of("", 1), other).calls).toEqual(names.concat("update").map((_, call) => ({ before: call, after: call })));
});

test("the new record of a step has another id in every run, and that is no difference", () => {
    const of = (newId: string) => {
        const { recording, ...others } = recorded([["e", 1, 0], line(1, 2), value(1, "target", `account ${newId.toUpperCase()}`), line(1, 5)]);
        return { recording: { ...recording, newId }, ...others };
    };
    const [one, other] = [of("c0a80001-0000-4000-8000-00000000000a"), of("c0a80002-0000-4000-8000-00000000000b")];
    expect(compareRuns(one, other).values).toEqual([]);
    const { plain } = compareRuns(one, other);
    // The recording cuts long texts, also in the middle of an id or of a word that looks like the beginning of one.
    for (const [was, is] of [
        ["c0a80001-0000-40…", "c0a80002-0000-40…"],
        ["c0a…", "c0b…"],
        ["c…", "c…"],
    ] as const)
        // prettier-ignore
        expect(plain.before(`account ${was}`)).toBe(plain.after(`account ${is}`));
    expect(plain.before("c…")).not.toContain("record");
});

test("does not guess the way of a run that has none", () => {
    const whole = recorded([["e", 1, 0], line(1, 2), line(1, 5)]);
    // Too large for its lines, but its exceptions are still there.
    const shortened = recorded([["e", 1, 0], ["x", 1, "FormatException", "No."], ["skip", 9000], line(1, 5)]);
    expect(compareRuns(whole, shortened)).toMatchObject({ parting: null, until: 0 });
    const withoutPdb = recorded([["c", 0, "Create", "task", "", null, null, 0, 1]]);
    expect(compareRuns(whole, withoutPdb)).toMatchObject({ parting: null, until: null });
    // A gap can be told without a number.
    expect(compareRuns(recorded([["e", 1, 0], line(1, 2), ["skip", 0], line(1, 5)]), recorded([["e", 1, 0], line(1, 2), line(1, 6)]))).toMatchObject({
        until: 1,
    });
});

test("says so when it can only compare the start, or not the code", () => {
    const steps: Told["steps"] = [[2], [3], [4], [3], [5]];
    const long = run({ steps, code: CODE, before: { 3: [["skip", 5000]] } });
    expect(compareRuns(long, run({ steps, code: CODE }))).toMatchObject({ parting: null, until: 3 });
    // What differs before the gap is known all the same.
    expect(compareRuns(long, run({ steps: [[2], [5]], code: CODE }))).toMatchObject({ parting: { before: { step: 0 }, after: { step: 0 } }, until: null });
    const changed = run({ steps, code: CODE, isNewer: true, builtAt: 1 });
    expect(compareRuns(run({ steps, code: CODE }), changed)).toMatchObject({ changes: [], unknownFiles: [FILE] });
});

test("the lines of a change lead from one text to the other", () => {
    const texts = ["", "a", "a b", "b a", "a a b", "b c a b", "c a b a c", "a b c d e f", "f e d c b a"].map((text) => text.split(" "));
    for (const before of texts) {
        for (const after of texts) {
            const lines = compareTexts(before, after).changes;
            const removed = new Set(lines.map((line) => line.before));
            const added = new Set(lines.map((line) => line.after));
            const kept = (all: string[], without: Set<number | null>) => all.filter((_, index) => !without.has(index + 1));
            expect(kept(before, removed)).toEqual(kept(after, added));
        }
    }
    // As few as possible.
    expect(compareTexts(["a", "b", "c", "d"], ["a", "c", "d", "e"]).changes).toHaveLength(2);
});
