import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { correct } from "../../src/adapters/fake/demoWorld";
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
