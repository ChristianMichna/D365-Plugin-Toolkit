import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { correct, ROOT, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import type { RawRecording } from "../../src/core/recording";
import { openProject } from "../support/openWindow";

const cells = (row: string) => {
    const [before, after] = within(screen.getByRole("row", { name: new RegExp(`^${row}`) })).getAllByRole("cell");
    return [before?.textContent, after?.textContent];
};
const lines = (name: string) => within(screen.getByRole("list", { name })).getAllByRole("listitem");

test("shows what a correction has changed, from the code to the result", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    expect(screen.queryByRole("button", { name: /vergleichen/ })).toBeNull();
    correct(world);
    await click("Erneut starten");
    await click("Mit früherem Lauf vergleichen");
    expect(screen.getByRole("heading", { name: "Der Lauf stürzt nicht mehr ab" })).toBeVisible();
    expect(screen.getByText(/Gleiche Eingaben, Builds von/)).toBeVisible();
    expect(cells("Ergebnis")).toEqual([expect.stringMatching(/^Absturz in Zeile 16/), "Ohne Fehler durchgelaufen"]);
    expect(cells("Ausgaben")).toEqual(["Keine", "ApprovalCount = 1"]);
    expect(cells("Aufrufe")).toEqual([expect.not.stringContaining("Create task"), expect.stringContaining("Create task")]);

    const code = lines("ApproveOpportunity.cs").map((line) => line.textContent);
    expect(code).toEqual([
        expect.stringMatching(/^14 .*estimatedvalue/),
        expect.stringMatching(/^15 .*ReadLimit/),
        expect.stringMatching(/^16 −.*value\.Value > limit/),
        expect.stringMatching(/^16 \+.*\(value\?\.Value \?\? 0\) > limit/),
        expect.stringMatching(/^17 /),
        expect.stringMatching(/^18 .*for/),
    ]);

    const before = within(screen.getByRole("region", { name: "Vorher" }));
    expect(before.getByText(/^System\.NullReferenceException/)).toBeVisible();
    expect(before.getByText("value = null")).toBeVisible();
    expect(before.getByText(/^Danach Zeile 18 von PluginBase\.cs: catch/)).toBeVisible();
    const after = within(screen.getByRole("region", { name: "Nachher" }));
    expect(after.getByText("steps = 1")).toBeVisible();
    expect(after.getByText(/^Danach Zeile 18: for/)).toBeVisible();

    await click("Zurück zum Lauf");
    expect(screen.getByRole("status")).toBeVisible();
});

test("compares with the last run that had the same inputs, and with any other of the same class", async () => {
    const { start, click, user } = await openProject();
    await start("Service contract");
    await click("Eingaben ändern");
    await start("Framework 2027");
    await click("Eingaben ändern");
    await start("Service contract");
    await click("Mit früherem Lauf vergleichen");
    expect(screen.getByRole("heading", { name: "Beide Läufe kommen zum gleichen Ergebnis" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Beide sind den gleichen Weg durch den Code gegangen" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Was sich im Code geändert hat" })).toBeNull();

    await user.selectOptions(screen.getByRole("combobox", { name: "Vorher" }), screen.getByRole("option", { name: /Absturz in Zeile 16/ }));
    expect(screen.getByRole("heading", { name: "Der Lauf stürzt nicht mehr ab" })).toBeVisible();
    expect(screen.getByText(/Andere Eingaben, gleicher Build/)).toBeVisible();
    // The record is another one, so its values differ long before the crash.
    expect(
        within(screen.getByRole("row", { name: /^value/ }))
            .getAllByRole("cell")
            .map((cell) => cell.textContent),
    ).toEqual(["null", "80000"]);
    // Both runs stand out in the list.
    const runs = within(screen.getByRole("group", { name: "Läufe" })).getAllByRole("button");
    expect(runs.map((run) => run.getAttribute("aria-pressed"))).toEqual(["true", "true", "false"]);
});

test("shows what a call has asked differently", async () => {
    const { start, click, world } = await openProject();
    await start("Service contract");
    for (const run of world.runs) run.recording = run.recording.replaceAll("Approval 2: ", "Release 2: ");
    await click("Erneut starten");
    await click("Mit früherem Lauf vergleichen");
    expect(screen.getByRole("heading", { name: "Die Läufe kommen zu verschiedenen Ergebnissen" })).toBeVisible();
    expect(lines("Create task: Anfrage").map((line) => line.textContent)).toEqual([
        "1 task",
        expect.stringMatching(/^2 −.*Approval 2: /),
        expect.stringMatching(/^2 \+.*Release 2: /),
        expect.stringMatching(/^3 .*regardingobjectid/),
    ]);
});

const FILE = `${ROOT}\\Sales\\ApproveOpportunity.cs`;

type Events = RawRecording["events"];

/** The next run of the project goes this way through this code. The code decides whether it is another build. */
function build(world: FakeWorld, code: string[], events: Events, others: Partial<RawRecording> = {}) {
    const text = code.join("\n");
    const file = world.files.get(FILE)!;
    if (file.text !== text) {
        for (const [path, each] of world.files)
            if (path.endsWith(".dll") || path.endsWith(".pdb")) world.files.set(path, { ...each, changedAt: each.changedAt + 1000 });
        world.files.set(FILE, { ...file, text });
    }
    const recording: RawRecording = {
        durationMs: 1,
        outputs: [],
        target: [],
        error: null,
        methods: [
            { name: "ApproveOpportunity.Execute", file: FILE },
            { name: "ApproveOpportunity.Build", file: FILE },
        ],
        events: [["e", 1, 0], ...events],
        ...others,
    };
    for (const run of world.runs) run.recording = JSON.stringify(recording);
}

const line = (number: number, frame = 1): Events[number] => ["l", frame, number, 0];
const create = (subject: string): Events[number] => ["c", 1, "Create", "task", `task\nsubject: "${subject}"`, null, null, 0, 1];
/** The run ends with this exception. */
const failing = (events: Events, message: string, type = "System.ServiceModel.FaultException"): [Events, Partial<RawRecording>] => [
    [...events, ["x", 1, type, message]],
    { error: { type, message, at: events.length + 1 } },
];

/** The second run compared with the first one. */
async function compareInWindow(first: (world: FakeWorld) => void, second: (world: FakeWorld) => void) {
    const opened = await openProject(first);
    await opened.start("Framework 2027");
    second(opened.world);
    await opened.click("Erneut starten");
    await opened.click("Mit früherem Lauf vergleichen");
    return opened;
}

const verdict = () => screen.getByRole("heading", { level: 1 }).textContent;
const side = (name: string) => within(screen.getByRole("region", { name }));

test("a run that does not start is not taken for the one in view", async () => {
    const { click, world } = await compareInWindow(
        () => {},
        () => {},
    );
    for (const path of [...world.files.keys()]) if (path.endsWith("Contoso.Sales.dll")) world.files.delete(path);
    await click("Erneut starten");
    expect(await screen.findByRole("alert")).toHaveTextContent("noch keinen Build");
});

test("does not call the code the same when nothing is known about it", async () => {
    await compareInWindow(
        (world) => build(world, ["old"], []),
        (world) => build(world, ["new"], []),
    );
    expect(screen.getByText(/keine Zeilen aufgezeichnet.* Ob sich der Code geändert hat, ist nicht bekannt/)).toBeVisible();
    expect(screen.queryByText(/ist gleich/)).toBeNull();
});

describe("two runs that fail tell", () => {
    const code = ["if (isLarge)", "    Log();", "service.Update(row);"];

    test("another error at the same line", async () => {
        await compareInWindow(
            (world) => build(world, code, ...failing([line(1), line(3)], "'contoso_nme' is no attribute")),
            (world) => build(world, code, ...failing([line(1), line(3)], "Principal user is missing prvWriteAccount")),
        );
        expect(verdict()).toBe("Der Lauf stürzt jetzt mit einem anderen Fehler ab");
    });

    test("the same error when only the way there was another one", async () => {
        await compareInWindow(
            (world) => build(world, code, ...failing([line(1), line(3)], "No.")),
            (world) => build(world, code, ...failing([line(1), line(2), line(3)], "No.")),
        );
        expect(verdict()).toBe("Der Lauf stürzt immer noch mit dem gleichen Fehler ab");
        expect(screen.getByRole("heading", { name: "Ab hier laufen beide auseinander" })).toBeVisible();
    });

    test("the same error at another line", async () => {
        await compareInWindow(
            (world) => build(world, code, ...failing([line(1)], "No.")),
            (world) => build(world, code, ...failing([line(1), line(3)], "No.")),
        );
        expect(verdict()).toBe("Der Lauf stürzt jetzt mit dem gleichen Fehler in einer anderen Zeile ab");
    });
});

test("the same error on changed lines claims nothing about the place", async () => {
    await compareInWindow(
        (world) => build(world, ["Load();", "Check(value.Value);", "End();"], ...failing([line(1), line(2)], "No.")),
        (world) =>
            build(world, ["Load();", "Check(value?.Value ?? 0);", "var name = account.Name.Trim();", "End();"], ...failing([line(1), line(2), line(3)], "No.")),
    );
    expect(verdict()).toBe("Der Lauf stürzt immer noch mit dem gleichen Fehler ab");
});

test("says that something else may have changed when two builds went through the same code", async () => {
    const code = ["End();"];
    await compareInWindow(
        (world) => build(world, code, [line(1)]),
        (world) => {
            build(world, ["Other();"], [line(1)]);
            build(world, code, [line(1)]);
        },
    );
    expect(screen.getByText(/ist gleich\. Etwas anderes kann sich geändert haben/)).toBeVisible();
});

test("says why there are no lines, and that later values were not read", async () => {
    await compareInWindow(
        (world) => {
            build(world, ["End();"], []);
            for (const path of [...world.files.keys()]) if (path.endsWith(".pdb")) world.files.delete(path);
        },
        (world) => build(world, ["End();"], [line(1), ["novalues"]]),
    );
    expect(screen.getByText(/keine Zeilen aufgezeichnet, weil sein Build keine PDB hat/)).toBeVisible();
    expect(screen.getByText(/Spätere Werte sind nicht verglichen/)).toBeVisible();
});

test("outputs in another order are no difference", async () => {
    const [one, other] = ["A", "B"].map((name) => ({ name, type: "Int32", text: "1" }));
    await compareInWindow(
        (world) => build(world, ["End();"], [line(1)], { outputs: [one!, other!] }),
        (world) => build(world, ["End();"], [line(1)], { outputs: [other!, one!] }),
    );
    expect(verdict()).toBe("Beide Läufe kommen zum gleichen Ergebnis");
    // Whoever reads with the keyboard goes on here.
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

test("a run that ends before the plug-in has started is not called one without a PDB", async () => {
    await compareInWindow(
        (world) => build(world, ["End();"], ...failing([], "Refused.")),
        (world) => build(world, ["End();"], [line(1)]),
    );
    const notice = screen.getByText(/keine Zeilen aufgezeichnet/);
    expect(notice).not.toHaveTextContent("PDB");
    expect(notice).not.toHaveTextContent("geändert");
    expect(screen.getByText(/gleicher Build/)).toBeVisible();
});

test("says that a call only one run made was refused", async () => {
    const refused: Events[number] = ["c", 1, "Create", "task", "task", null, "Principal user is missing prvCreateActivity", 0, 1];
    await compareInWindow(
        (world) => build(world, ["Try();"], [line(1)]),
        (world) => build(world, ["Try();"], [line(1), refused]),
    );
    expect(cells("Aufrufe")).toEqual(["Keine", "Create task (Abgelehnt)"]);
    expect(lines("Create task: Abgelehnt").map((each) => each.textContent)).toEqual(["1 +Principal user is missing prvCreateActivity"]);
});

test("gives new records one name in the language of the window, and does not take their ids for a difference", async () => {
    const made = (id: string, subject: string): Events => [
        line(1),
        ["c", 1, "Create", "task", "task", id, null, 0, 1],
        line(2),
        ["c", 1, "Update", "task", `task ${id}\n  subject: "${subject}"`, null, null, 0, 1],
    ];
    const [first, second] = ["11111111-0000-4000-8000-0000000000a1", "11111111-0000-4000-8000-0000000000a2"];
    const output = (id: string) => ({ outputs: [{ name: "Task", type: "EntityReference", text: `task ${id}` }] });
    await compareInWindow(
        (world) => build(world, ["Create();", "Update();"], made(first, "Old"), output(first)),
        (world) => build(world, ["Create();", "Update();"], made(second, "New"), output(second)),
    );
    expect(cells("Ausgaben")).toEqual(["Task = task neuer Datensatz 1", "Task = task neuer Datensatz 1"]);
    expect(lines("Update task: Anfrage").map((each) => each.textContent)).toEqual([
        "1 task neuer Datensatz 1",
        expect.stringMatching(/^2 −.*Old/),
        expect.stringMatching(/^2 \+.*New/),
    ]);
});

test("a text that only one recording has cut is no difference", async () => {
    await compareInWindow(
        (world) => build(world, ["Create();"], [line(1), ["c", 1, "Create", "task", `${"a".repeat(500)}…`, null, null, 0, 1]]),
        (world) => build(world, ["Create();"], [line(1), ["c", 1, "Create", "task", "a".repeat(900), null, null, 0, 1]]),
    );
    expect(verdict()).toBe("Beide Läufe kommen zum gleichen Ergebnis");
    expect(screen.getByText(/hat lange Texte oder Listen gekürzt/)).toBeVisible();
});

test("names the line that has thrown, also when a method it called ran last", async () => {
    const code = ["void Execute()", "    service.Update(Build(target));", "Row Build(Row target)", "    return target;"];
    const way: Events = [line(2), ["e", 2, 1], line(4, 2)];
    await compareInWindow(
        (world) => build(world, code, ...failing(way, "No.")),
        (world) => build(world, code, way),
    );
    const before = side("Vorher");
    expect(before.getByText("In Zeile 4 von ApproveOpportunity.cs: return target;")).toBeVisible();
    expect(before.getByText("Ausgelöst in Zeile 2: service.Update(Build(target));")).toBeVisible();
});

test("shows no code that may not be the one that ran", async () => {
    const code = ["var a = 1;", "if (a > b)", "    Log();", "Save();"];
    await compareInWindow(
        (world) => build(world, code, [line(1), line(2), line(3)]),
        (world) => {
            build(world, code, [line(1), line(2), line(4)]);
            world.files.set(FILE, { text: ["// new", ...code].join("\n"), changedAt: Date.now() + 1000 });
        },
    );
    expect(side("Vorher").getByText("In Zeile 2 von ApproveOpportunity.cs: if (a > b)")).toBeVisible();
    expect(side("Nachher").getByText("In Zeile 2 von ApproveOpportunity.cs")).toBeVisible();
    expect(screen.getByText(/^Wie der Code von ApproveOpportunity\.cs beim Build aussah, ist nicht bekannt/)).toBeVisible();
});

test("claims no difference that may only come from shifted lines", async () => {
    const [file, call] = [FILE, create("Same")];
    const set = (value: string): Events[number] => ["v", 1, "n", "int", value];
    await compareInWindow(
        (world) => {
            build(world, ["var n = 0;", "n = Load();", "Create(n);"], [line(1), set("0"), line(2), set("5"), line(3), call]);
            // Changed since, but not built yet.
            world.files.set(file, { text: "// new", changedAt: Date.now() + 1000 });
        },
        (world) => {
            build(world, ["var n = 0;", "Log();", "n = Load();", "Create(n);"], [line(1), set("0"), line(2), line(3), set("5"), line(4), call]);
            for (const [path, each] of world.files) world.files.set(path, { ...each, changedAt: path === file ? 0 : Date.now() + 2000 });
        },
    );
    expect(verdict()).toBe("Beide Läufe kommen zum gleichen Ergebnis");
    expect(screen.getByRole("heading", { name: "Nach den Nummern der Zeilen laufen beide ab hier auseinander" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Aufrufe, die anders waren" })).toBeNull();
    expect(screen.queryByRole("row", { name: /^n / })).toBeNull();
    expect(screen.getByText(/^Von ApproveOpportunity\.cs kennt das Tool nicht den Code beider Builds/)).toBeVisible();
});

test("knows where the runs parted when only one of them went on into another file", async () => {
    const [code, other] = [["Load();", "Save();"], `${ROOT}\\Sales\\PlanVisit.cs`];
    await compareInWindow(
        (world) => build(world, code, ...failing([line(1)], "No.")),
        (world) => {
            build(world, ["Load();", "Save();", ""], [line(1), line(2), ["e", 2, 1], line(3, 2)], {
                methods: [
                    { name: "ApproveOpportunity.Execute", file: FILE },
                    { name: "PlanVisit.Execute", file: other },
                ],
            });
        },
    );
    expect(screen.getByRole("heading", { name: "Ab hier laufen beide auseinander" })).toBeVisible();
    expect(screen.getByText(/^Von PlanVisit\.cs kennt das Tool/)).not.toHaveTextContent("Nummern");
});

test("shows the calls that only one of the runs has made", async () => {
    const code = ["if (isLarge)", "    Create(large);", "else Create(small);"];
    await compareInWindow(
        (world) => build(world, code, [line(1), line(2), create("Large")]),
        (world) => build(world, code, [line(1), line(3), create("Small")]),
    );
    expect(cells("Aufrufe")).toEqual(["Create task", "Create task"]);
    expect(screen.getByText(/nur vorher/)).toHaveTextContent("Create task nur vorher Zeile 2, ApproveOpportunity.cs");
    expect(screen.getByText(/nur nachher/)).toHaveTextContent("Create task nur nachher Zeile 3, ApproveOpportunity.cs");
    expect(screen.getAllByRole("list", { name: "Create task: Anfrage" }).map((list) => list.textContent)).toEqual([
        expect.stringContaining('subject: "Large"'),
        expect.stringContaining('subject: "Small"'),
    ]);
});

test("says of a long run how far it is compared, and that changed lines are not", async () => {
    const way = (number: number): Events => [line(1), line(2), ["skip", number], line(3)];
    await compareInWindow(
        (world) => build(world, ["var a = 1;", "Save(a);", "End();"], way(5)),
        (world) => build(world, ["var a = 2;", "Save(a);", "End();"], way(5)),
    );
    expect(screen.getByText(/bis dahin gingen beide den gleichen Weg, abgesehen von dem, was in geänderten Zeilen lief/)).toBeVisible();
});

test("compares what a step has made of its Target, and says when the step itself has changed", async () => {
    const { click, pickRecord, user, world } = await openProject();
    await click(/^WatchAccount\s*Update/);
    await pickRecord("Datensatz", "Contoso ?6f");
    await click(/^Spalte 1: /);
    await click(/^telephone1/);
    await user.type(await screen.findByRole("textbox", { name: "telephone1" }), "040 1");
    await click("Probelauf starten");
    await click("Eingaben ändern");
    await user.type(await screen.findByRole("textbox", { name: "telephone1" }), " 2");
    await click("Probelauf starten");
    await click("Mit früherem Lauf vergleichen");
    expect(cells("Änderungen am Target")).toEqual([expect.stringContaining('telephone1 = "0401"'), expect.stringContaining('telephone1 = "04012"')]);
    expect(verdict()).toBe("Die Läufe kommen zu verschiedenen Ergebnissen");
    expect(screen.queryByText(/verschieden registriert/)).toBeNull();

    world.steps[0]!.configuration = "strict";
    window.dispatchEvent(new Event("focus"));
    await waitFor(async () => {
        await click("Erneut starten");
        await click("Mit früherem Lauf vergleichen");
        expect(screen.getByText(/verschieden registriert/)).toBeVisible();
    });
});

test("names the types of outputs that look the same", async () => {
    const output = (type: string) => ({ outputs: [{ name: "Status", type, text: "5" }] });
    await compareInWindow(
        (world) => build(world, ["End();"], [line(1)], output("Int32")),
        (world) => build(world, ["End();"], [line(1)], output("OptionSetValue")),
    );
    expect(cells("Ausgaben")).toEqual(["Status = 5 (Int32)", "Status = 5 (OptionSetValue)"]);
});
