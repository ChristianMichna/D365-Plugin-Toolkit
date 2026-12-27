import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { currentLine, openProject, result, value, values } from "../support/openWindow";

test("a crash opens at its line, with the reason and the values", async () => {
    const { start } = await openProject();
    await start("Framework 2027");
    expect(within(result()).getByRole("heading", { name: "Absturz in Zeile 16 von ApproveOpportunity.cs" })).toBeVisible();
    expect(within(result()).getByText("Alles zurückgerollt")).toBeVisible();
    expect(currentLine()).toContain("value.Value > limit");
    expect(value("value")).toBe("null");
    expect(value("limit")).toBe("50000");
    expect(values().getByText("System.NullReferenceException")).toBeVisible();
    // The value stands behind the line that has set it.
    expect(screen.getByText("value = null")).toBeVisible();
});

test("goes through the code step by step, also into another method", async () => {
    const { start, click } = await openProject();
    await start("Framework 2027");
    await click("Ein Schritt zurück");
    expect(currentLine()).toBe("37        }");
    expect(screen.getByText("ApproveOpportunity.ReadLimit")).toBeVisible();
    await click(/RetrieveMultiple con_setting/);
    expect(currentLine()).toContain("RetrieveMultiple(query)");
    expect(values().getByText(/con_value: "50000"/)).toBeVisible();
    await click("Zu Zeile 11");
    expect(currentLine()).toContain("service.Retrieve(");
    expect(value("target")).toContain("opportunity 6f1c2a40");
});

test("shows on the timeline what was asked and answered, and leads back to the line", async () => {
    const { start, click } = await openProject();
    await start("Service contract");
    expect(within(result()).getByText("ApprovalCount")).toBeVisible();
    // The class of the user, not the base class before it.
    expect(currentLine()).toContain('context.InputParameters["Target"]');
    await click("Zeitachse");
    const calls = within(screen.getByRole("group", { name: "Aufrufe dieses Laufs" })).getAllByRole("button");
    expect(calls.map((call) => call.textContent)).toEqual([
        expect.stringMatching(/^Retrieve opportunityZeile 11, ApproveOpportunity\.cs41 ms/),
        expect.stringMatching(/^RetrieveMultiple con_setting/),
        expect.stringMatching(/^Create task/),
        expect.stringMatching(/^Create task/),
        expect.stringMatching(/^Trace: 2 approvals/),
    ]);
    await click(/^Retrieve opportunity/);
    expect(screen.getByText(/columns: name, estimatedvalue, ownerid/)).toBeVisible();
    await click("Im Code zeigen");
    expect(currentLine()).toContain("service.Retrieve(");
});

test("keeps the runs of this window, and runs again with the same inputs", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    await click("Erneut starten");
    const runs = within(screen.getByRole("group", { name: "Läufe" }));
    await expect.poll(() => runs.getAllByRole("button")).toHaveLength(2);
    expect(world.asked[1]).toEqual(world.asked[0]);
});

test("an earlier run stays in view when the next one does not start", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    for (const path of [...world.files.keys()]) if (path.endsWith("Contoso.Sales.dll")) world.files.delete(path);
    await click("Erneut starten");
    expect(await screen.findByText(/noch keinen Build/)).toBeVisible();
    expect(currentLine()).toContain("value.Value > limit");
});

test("says that the code is newer than the build", async () => {
    const { start, world } = await openProject();
    world.files.get("C:\\Source\\Contoso\\Sales\\ApproveOpportunity.cs")!.changedAt = Date.now() + 1;
    await start("Framework 2027");
    expect(screen.getByText(/nach dem Build geändert/)).toBeVisible();
});

test("without a PDB there are only the calls", async () => {
    const { start, world } = await openProject((demo) => {
        for (const path of [...demo.files.keys()]) if (path.endsWith(".pdb")) demo.files.delete(path);
    });
    const run = world.runs[1]!;
    const recording = JSON.parse(run.recording) as { events: unknown[][] };
    recording.events = recording.events.flatMap((event) => (event[0] === "c" ? [[event[0], 0, ...event.slice(2)]] : []));
    run.recording = JSON.stringify(recording);
    await start("Service contract");
    expect(screen.getByText(/keine PDB/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Code" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Retrieve opportunity/ })).toBeVisible();
});

test("leads back to the start when somebody has taken the helper away", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    world.helper = null;
    await click("Erneut starten");
    expect(await screen.findByRole("button", { name: "Helfer installieren" })).toBeVisible();
});
