import { expect, test } from "vitest";
import approveCode from "../../helper/Samples/Sales/ApproveOpportunity.cs?raw";
import cleanPhoneCode from "../../helper/Samples/Sales/CleanPhone.cs?raw";
import approve from "../../src/adapters/fake/demo/approve.json?raw";
import approveCrash from "../../src/adapters/fake/demo/approveCrash.json?raw";
import cleanPhone from "../../src/adapters/fake/demo/cleanPhone.json?raw";
import cleanPhoneRefused from "../../src/adapters/fake/demo/cleanPhoneRefused.json?raw";
import { insideOf, statementsIn } from "../../src/core/code";
import { notesOf, visitsOf, type LineNote } from "../../src/core/lineNotes";
import { readRecording, type RawRecording } from "../../src/core/recording";

const tell = (note: LineNote): string => {
    if (note.kind === "value") return `${note.name}: ${note.before === null ? "" : `${note.before} -> `}${note.text}`;
    if (note.kind === "call") return `${note.call.message} ${note.call.table}`;
    if (note.kind === "thrown") return `${note.type}${note.isCrash ? " ends the run" : ""}`;
    return note.kind === "trace" ? note.text : String(note.isMet);
};

/** What each line of a file has done the first or the last time. */
function told(raw: string | RawRecording, code: string, isLast = false): Record<number, string[]> {
    const recording = readRecording(typeof raw === "string" ? (JSON.parse(raw) as RawRecording) : raw);
    const file = [...recording.stoppable.keys()].find((path) => !path.includes("PluginBase"))!;
    return Object.fromEntries(
        [...visitsOf(recording, file)].flatMap(([line, visits]) => {
            const notes = notesOf(recording, (isLast ? visits.at(-1) : visits[0]) ?? 0, code.split("\n")).map(tell);
            return notes.length ? [[line, notes]] : [];
        }),
    );
}

test("tells what each line of a run has done", () => {
    expect(told(cleanPhone, cleanPhoneCode)).toEqual({
        12: ['context: message: Update, stage: 20, depth: 1, inputs: Target: account, telephone1: "0176 / 123-45"'],
        13: ['target: account, telephone1: "0176 / 123-45"'],
        14: ['entered: "0176 / 123-45"'],
        15: ["false"],
        17: ['cleaned: "+4917612345"'],
        18: ["false"],
        22: ['target: telephone1: "0176 / 123-45" -> "+4917612345"'],
        27: ['digits: "017612345"'],
    });
    const refused = told(cleanPhoneRefused, cleanPhoneCode);
    expect(refused[18]).toEqual(["true"]);
    expect(refused[20]).toEqual(["Microsoft.Xrm.Sdk.InvalidPluginExecutionException ends the run"]);
});

test("tells of calls, of traces and of each time a loop was run", () => {
    const first = told(approve, approveCode);
    expect(first[11]).toEqual([expect.stringMatching(/^deal: opportunity, name: "Framework 2027", ownerid: systemuser/), "Retrieve opportunity"]);
    expect(first[18]).toEqual(["step: 1"]);
    expect(first[27]).toEqual(["2 approvals"]);
    expect(told(approve, approveCode, true)[18]).toEqual(["step: 2 -> 3"]);
    expect(told(approveCrash, approveCode)[16]).toEqual(["System.NullReferenceException ends the run"]);
});

const run = (lines: number[], more: RawRecording["events"] = []): RawRecording => ({
    durationMs: 1,
    outputs: [],
    target: [],
    error: null,
    methods: [{ name: "A.Run", file: "A.cs" }],
    events: [["e", 1, 0], ...lines.map((line): RawRecording["events"][number] => ["l", 1, line, 0]), ...more],
});

test.each<[string, string[], number[], string[] | undefined]>([
    ["a statement in the next line that ran", ["if (a)", "    b();", "c();"], [1, 2, 3], ["true"]],
    ["one that did not", ["if (a)", "    b();", "c();"], [1, 3], ["false"]],
    ["a bracket behind the condition", ["if (a) {", "    b();", "}", "c();"], [1, 2], ["true"]],
    ["a condition over two lines, with a bracket in a text", ['if (a == ")"', "    && b)", "{", "    // why", "    c();", "}", "d();"], [1, 5, 7], ["true"]],
    ["the same line again", ["if (a) return;", "b();"], [1, 1], ["true"]],
    ["another branch", ["} else if (a) {", "    b();", "} else {", "    c();", "}"], [1, 4], ["false"]],
    ["nothing afterwards", ["if (a)", "    b();"], [1], undefined],
    ["no condition", ["a = b;", "c();"], [1, 2], undefined],
])("says whether a condition was met: %s", (_, code, lines, expected) => {
    expect(told(run(lines), code.join("\n"))[1]).toEqual(expected);
});

test("says nothing about a condition when the recording has a gap behind it", () => {
    expect(
        told(
            run(
                [1],
                [
                    ["skip", 9],
                    ["l", 1, 2, 0],
                ],
            ),
            "if (a)\n    b();",
        ),
    ).toEqual({});
});

test("finds what is inside a class, and where a run could stop", () => {
    const lines = cleanPhoneCode.split("\n");
    const inside = insideOf(lines, "CleanPhone");
    expect(inside).toEqual({ first: 10, last: 29, indent: 8 });
    const recorded = readRecording(JSON.parse(cleanPhone) as RawRecording);
    const isBracket = (line: number) => /^[{}]$/.test(lines[line - 1]!.trim());
    expect([...statementsIn(lines, inside)]).toEqual([...recorded.stoppable.values()].flatMap((all) => [...all]).filter((line) => !isBracket(line)));
    const approved = approveCode.split("\n");
    // Not in the middle of a statement.
    expect([...statementsIn(approved, insideOf(approved))]).toEqual([10, 11, 14, 15, 16, 18, 20, 27, 28, 33, 34, 35, 36]);
    expect(insideOf(["var a = 1;", "a++;"])).toEqual({ first: 1, last: 2, indent: 0 });
});
