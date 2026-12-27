import { expect, test } from "vitest";
import approveCode from "../../helper/Samples/Sales/ApproveOpportunity.cs?raw";
import cleanPhoneCode from "../../helper/Samples/Sales/CleanPhone.cs?raw";
import approve from "../../src/adapters/fake/demo/approve.json?raw";
import approveCrash from "../../src/adapters/fake/demo/approveCrash.json?raw";
import cleanPhone from "../../src/adapters/fake/demo/cleanPhone.json?raw";
import cleanPhoneRefused from "../../src/adapters/fake/demo/cleanPhoneRefused.json?raw";
import { codeOnly, insideOf, statementsIn } from "../../src/core/code";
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
            const notes = notesOf(recording, (isLast ? visits.at(-1) : visits[0]) ?? 0, codeOnly(code.split("\n"))).map(tell);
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

/** @param stops The lines the build can stop at. Without them every line. */
const run = (lines: number[], more: RawRecording["events"] = [], stops = [1, 2, 3, 4, 5, 6, 7]): RawRecording => ({
    durationMs: 1,
    outputs: [],
    target: [],
    error: null,
    methods: [{ name: "A.Run", file: "A.cs", lines: stops }],
    events: [["e", 1, 0], ...lines.map((line): RawRecording["events"][number] => ["l", 1, line, 0]), ...more],
});

test.each<[string, string[], number[], string[] | undefined, number[]?]>([
    ["a statement in the next line that ran", ["if (a)", "    b();", "c();"], [1, 2, 3], ["true"]],
    ["one that did not", ["if (a)", "    b();", "c();"], [1, 3], ["false"]],
    ["a bracket behind the condition", ["if (a) {", "    b();", "}", "c();"], [1, 2], ["true"]],
    ["a condition over two lines, with a bracket in a text", ['if (a == ")"', "    && b)", "{", "    // why", "    c();", "}", "d();"], [1, 5, 7], ["true"]],
    ["the same line again", ["if (a) return;", "b();", "{"], [1, 1], ["true"]],
    ["another line instead", ["if (a) return;", "b();", "{"], [1, 2], ["false"]],
    ["another statement behind it", ["if (a) b(); c();", "{"], [1, 1], undefined],
    ["another statement behind it in the next line", ["if (a)", "    b(); c();", "{"], [1, 2], undefined],
    ["another statement behind its brackets", ["if (a) { b(); } c();", "{"], [1, 1], undefined],
    ["a lambda in the statement", ["if (a) b(() => { c(); });", "d();", "{"], [1, 1], ["true"]],
    ["a text within a text", ['if ($"{b(")", c)}" != "")', "    d();", "e();"], [1, 2], ["true"]],
    // As recorded from real builds: one for release has no stop at the jump, nor at the head of an endless loop.
    ["a jump in a build for release", ["if (a) continue;", "b();", "}"], [1, 2], undefined],
    ["the next round of a loop in a build for release", ["if (a) {", "    b();", "}"], [1, 1], undefined],
    ["the end of the method, where some builds go at a return", ["if (a) return;", "b();", "}"], [1, 3], undefined],
    ["a block that begins with try", ["if (a)", "{", "    try {", "        b();", "    } finally { c(); }", "}", "d();"], [1, 4], ["true"], [1, 4, 5, 7]],
    ["a block in which nothing can stop", ["if (a)", "{", "    int b;", "}", "c();"], [1, 5], undefined, [1, 5]],
    ["the other branch behind the last bracket", ["if (a) {", "    b();", "} else {", "    c();", "}"], [1, 3], undefined],
    ["both branches in one line", ["if (a) b(); else c();", "d();"], [1, 1], undefined],
    ["the bracket of the branch before", ["} else if (a) {", "    b();", "} else {", "    c();", "}"], [1, 4], undefined],
    ["nothing afterwards", ["if (a)", "    b();"], [1], undefined],
    ["no condition", ["a = b;", "c();"], [1, 2], undefined],
])("says whether a condition was met: %s", (_, code, lines, expected, stops) => {
    expect(told(run(lines, [], stops), code.join("\n"))[1]).toEqual(expected);
});

test.each(["true", "false"])("a lambda on the line of a condition is no other time of it: %s", (isMet) => {
    const inLambda = (frame: number): RawRecording["events"] => [
        ["e", frame, 1],
        ["l", frame, 2, 0],
        ["v", frame, "twice", "int", "2"],
        ["l", frame, 2, 0],
    ];
    const raw = run([1, 2], [...inLambda(2), ...inLambda(3), ["l", 1, isMet === "true" ? 3 : 4, 0]]);
    raw.methods.push({ name: "A.Run", file: "A.cs", lines: [2] });
    const code = "{\nif (all.Any(n => { var twice = n * 2; return twice > 2; }))\n    b();\nc();";
    for (const isLast of [false, true]) expect(told(raw, code, isLast)[2]).toEqual([isMet]);
});

test("what a lambda on the line does stands beside it, also when it runs later", () => {
    const inLambda = (frame: number, ...then: RawRecording["events"]): RawRecording["events"] => [["e", frame, 1], ["l", frame, 2, 0], ...then];
    const create: RawRecording["events"][number] = ["c", 2, "Create", "task", "", "", null, 0, 1];
    const raw = run([1, 2], [...inLambda(2, create), ["l", 1, 3, 0], ...inLambda(3, ["x", 3, "System.Exception", "No."])]);
    raw.methods.push({ name: "A.Run", file: "A.cs", lines: [2] });
    expect(told(raw, "{\nvar ids = rows.Select(row => service.Create(row));\nreturn ids.Last();")).toEqual({ 2: ["System.Exception", "Create task"] });
});

test("what a lambda does stands only beside the time of the line that called it", () => {
    const inLambda = (frame: number, table: string): RawRecording["events"] => [
        ["e", frame, 1],
        ["l", frame, 2, 0],
        ["c", frame, "Create", table, "", "", null, 0, 1],
    ];
    const raw = run([1, 2], [...inLambda(2, "task"), ["l", 1, 1, 0], ["l", 1, 2, 0], ...inLambda(3, "account")]);
    raw.methods.push({ name: "A.Run", file: "A.cs", lines: [2] });
    const code = "foreach (var rows in all)\n    rows.ForEach(row => service.Create(row));";
    expect(told(raw, code)[2]).toEqual(["Create task"]);
    expect(told(raw, code, true)[2]).toEqual(["Create account"]);
});

test("says nothing about a condition that a method it calls has ended with an exception", () => {
    const thrown: RawRecording["events"] = [
        ["e", 2, 0],
        ["l", 2, 6, 0],
        ["x", 2, "System.Exception", "No."],
        ["l", 1, 4, 0],
    ];
    expect(told(run([1], thrown), "if (Check(a))\n    b();\n}\ncatch (Exception) { }")[1]).toBeUndefined();
});

test("says nothing about a condition below a loop that has no stop of its own", () => {
    expect(told(run([2, 2]), "for (;;)\n    if (a) break;\n{")[2]).toBeUndefined();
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
    const inside = insideOf(codeOnly(lines), ["CleanPhone"]);
    expect(inside).toEqual({ first: 10, last: 29, indent: 8 });
    const recorded = readRecording(JSON.parse(cleanPhone) as RawRecording);
    const isBracket = (line: number) => /^[{}]$/.test(lines[line - 1]!.trim());
    expect([...statementsIn(codeOnly(lines), inside)]).toEqual([...recorded.stoppable.values()].flatMap((all) => [...all]).filter((line) => !isBracket(line)));
    const approved = codeOnly(approveCode.split("\n"));
    // Not in the middle of a statement.
    expect([...statementsIn(approved, insideOf(approved))]).toEqual([10, 11, 14, 15, 16, 18, 20, 27, 28, 33, 34, 35, 36]);
    expect(insideOf(["var a = 1;", "a++;"])).toEqual({ first: 1, last: 2, indent: 0 });
});

test("finds a class among others, and its end behind a text that is not indented", () => {
    const code = codeOnly([
        "class First",
        "{",
        "    void Run() { }",
        "}",
        "class Second : First // class Third",
        "{",
        '    string query = @"',
        '<fetch top=""1"">',
        "}",
        '</fetch>";',
        "    void Run() { }",
        "}",
    ]);
    expect(insideOf(code, ["Second"])).toMatchObject({ first: 7, last: 11 });
    expect(insideOf(code, ["C++Helper", "Second"])).toMatchObject({ first: 7 });
    expect(insideOf(code, ["Third"])).toMatchObject({ first: 3, last: 3 });
});

test("does not take values and parts of a statement for places to stop at", () => {
    const code = codeOnly(
        `class A
{
    void Run()
    {
        var ids = rows
            .Where(row =>
            {
                Count(row);
                return row.Id != null;
            })
            .Select(row => row.Id);
        var task = new Task
        {
            Id = 1,
            Names = { "a" },
        };
        switch (ids.Count)
        {
            case 1:
                Save(task);
                break;
        }
        for (var i = 0; i < 2; i++)
            Save(new Task {
                Id = i });
        if (ids.Count > 1)
        {
            Save(task);
        }
        else
            Save(null);
    }
}`.split("\n"),
    );
    expect([...statementsIn(code, insideOf(code))].filter((line) => line > 4)).toEqual([5, 8, 9, 12, 17, 20, 21, 23, 24, 26, 28, 31]);
});
