import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { currentLine, details, openProject, result, runs, value } from "../support/openWindow";

/** The line with this number, with what stands beside it. */
const line = (number: number) => screen.getAllByRole("listitem").find((each) => each.textContent.startsWith(String(number)))?.textContent;

test("shows the code of the class before anything runs", async () => {
    const { click } = await openProject();
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
    await screen.findByRole("group", { name: "Code von ApproveOpportunity.cs" });
    expect(line(16)).toContain("value.Value > limit");
    // What every file begins with only comes when the user wants it.
    expect(screen.queryByText(/^using/)).toBeNull();
    await click(/^Zeilen 1 bis \d+ ausgeblendet/);
    expect(line(1)).toContain("using");
});

test("a crash opens at its line, with the reason and the values", async () => {
    const { start } = await openProject();
    await start("Framework 2027");
    expect(result().getByRole("heading", { name: "Absturz in Zeile 16 von ApproveOpportunity.cs" })).toBeVisible();
    expect(result().getByText(/alles zurückgerollt/)).toBeVisible();
    expect(result().getByText("System.NullReferenceException")).toBeVisible();
    expect(currentLine()).toContain("value.Value > limit");
    expect(currentLine()).toContain("NullReferenceException:");
    expect(value("value")).toBe("null");
    expect(value("limit")).toBe("50000");
    // The value stands beside the line that has set it.
    expect(line(14)).toMatch(/null$/);
    expect(line(15)).toMatch(/50000$/);
});

test("the list tells how a class has ended, and nothing of the ones that did not run", async () => {
    const { start, user } = await openProject();
    await start("Framework 2027");
    await user.click(within(screen.getByRole("heading", { level: 1 })).getByRole("button"));
    const list = within(screen.getByRole("group", { name: "Was läuft" }));
    expect(list.getByRole("button", { name: /^ApproveOpportunity/ })).toHaveTextContent("Absturz");
    expect(list.getAllByText(/^(Absturz|Erfolgreich|Noch nicht gelaufen)$/)).toHaveLength(1);
});

test("goes through the code line by line, also into another method", async () => {
    const { start, click, user } = await openProject();
    await start("Framework 2027");
    await click("Zurück");
    // Not at the bracket that ends the method.
    expect(currentLine()).toMatch(/^36.*return/);
    await click(/^Aufrufe an D365/);
    await user.click(details().getByText(/^RetrieveMultiple con_setting/));
    await user.click(details().getAllByRole("button", { name: "Zeile 35" })[0]!);
    expect(currentLine()).toContain("RetrieveMultiple(query)");
    expect(details().getByText(/^\[1\]\s+con_setting c0a8.*con_value: "50000"/s)).toBeVisible();
    await click(/service\.Retrieve\(/);
    expect(currentLine()).toMatch(/^11/);
    await click("Variablen");
    expect(value("target")).toContain("opportunity 6f1c2a40");
    screen.getByRole("group", { name: /^Code von/ }).focus();
    await user.keyboard("{ArrowDown}");
    expect(currentLine()).toMatch(/^14/);
    await user.keyboard("{ArrowUp}");
    expect(currentLine()).toMatch(/^11/);
});

test("shows what came of the run, and what was asked and answered", async () => {
    const { start, click, user } = await openProject();
    await start("Service contract");
    expect(value("ApprovalCount")).toBe("2");
    expect(details().getAllByText("Create task")).toHaveLength(2);
    // The class of the user, not the base class before it.
    expect(currentLine()).toContain('context.InputParameters["Target"]');
    await click(/^Aufrufe an D365/);
    await user.click(details().getByText("Retrieve opportunity"));
    expect(details().getByText(/columns: name, estimatedvalue, ownerid/)).toBeVisible();
    await click(/^Trace/);
    expect(details().getByText(/^2 approvals/)).toBeVisible();
});

test("keeps the runs of this window, and runs again with the same inputs", async () => {
    const { start, run, click, world } = await openProject();
    await start("Framework 2027");
    await run();
    await click("Frühere Läufe");
    expect(runs()).toHaveLength(2);
    expect(world.asked[1]).toEqual(world.asked[0]);
});

test("an earlier run stays in view when the next one does not start", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    for (const path of [...world.files.keys()]) if (path.endsWith("Contoso.Sales.dll")) world.files.delete(path);
    await click("Starten");
    expect(await screen.findByText(/noch keinen Build/)).toBeVisible();
    expect(currentLine()).toContain("value.Value > limit");
});

test("says when the run in view is not the one of the inputs in view", async () => {
    const { start, pickRecord, run } = await openProject();
    await start("Framework 2027");
    await pickRecord("Target", "Service contract");
    expect(result().getByText(/noch der Lauf davor/)).toBeVisible();
    await run();
    expect(result().queryByText(/noch der Lauf davor/)).toBeNull();
});

test("a run of another class changes nothing of what is in view", async () => {
    const { pickRecord, choose, click, start, compare, host } = await openProject();
    await start("Framework 2027");
    await start("Service contract");
    await choose(/^PlanVisit/);
    await pickRecord("Account", "Contoso ?6f");
    const { execute } = host.actions;
    let goOn = () => {};
    const held = new Promise<void>((resolve) => (goOn = resolve));
    host.actions.execute = (...order) => held.then(() => execute(...order));
    await click("Starten");
    await choose(/^ApproveOpportunity/);
    await compare();
    const compared = () => screen.getByRole("main").textContent;
    const before = compared();
    goOn();
    expect(await screen.findByRole("button", { name: "Starten" })).toBeEnabled();
    expect(compared()).toBe(before);
});

test("a start that has failed shows with the class it belongs to", async () => {
    const { pickRecord, choose, click, host } = await openProject();
    await pickRecord("Target", "Framework 2027");
    const { execute } = host.actions;
    let fail = () => {};
    host.actions.execute = () => new Promise((_, reject) => (fail = () => reject(new Error("The sandbox is busy."))));
    await click("Starten");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Läuft/ })).toBeDisabled());
    await choose(/^PlanVisit/);
    fail();
    expect(await screen.findByRole("button", { name: "Starten" })).toBeEnabled();
    expect(screen.queryByText(/The sandbox is busy/)).toBeNull();
    host.actions.execute = execute;
    await choose(/^ApproveOpportunity/);
    expect(await screen.findByText(/The sandbox is busy/)).toBeVisible();
    // Nor does it say anything of other inputs.
    await pickRecord("Target", "Service contract");
    expect(screen.queryByText(/The sandbox is busy/)).toBeNull();
    await pickRecord("Target", "Framework 2027");
    expect(screen.getByText(/The sandbox is busy/)).toBeVisible();
});

test("says that the code is newer than the build", async () => {
    const { start, world } = await openProject();
    world.files.get("C:\\Source\\Contoso\\Sales\\ApproveOpportunity.cs")!.changedAt = Date.now() + 1;
    await start("Framework 2027");
    expect(screen.getByText(/nach dem Build geändert/)).toBeVisible();
});

test("says which lines did not run, but only when the recording knows all of them", async () => {
    const { start, world } = await openProject();
    await start("Framework 2027");
    expect(line(18)).toContain("nicht gelaufen");
    expect(line(14)).not.toContain("nicht gelaufen");
    const run = world.runs.find(({ className, recording }) => className.endsWith("ApproveOpportunity") && recording.includes("NullReference"))!;
    const recording = JSON.parse(run.recording) as { events: unknown[][] };
    recording.events.splice(-1, 0, ["skip", 900]);
    run.recording = JSON.stringify(recording);
    await start("Framework 2027");
    expect(screen.getByText(/900/)).toBeVisible();
    expect(line(18)).not.toContain("nicht gelaufen");
});

test("shows the class that is run when there is another one in its file", async () => {
    const { click } = await openProject((world) => {
        const file = world.files.get("C:\\Source\\Contoso\\Sales\\ApproveOpportunity.cs")!;
        // Above the class and below it.
        file.text =
            file.text.replace(/^(.*class ApproveOpportunity)/m, "public class Limits\n{\n    public int Most;\n}\n\n$1") +
            "\npublic class Last\n{\n    public int Least;\n}\n";
    });
    await screen.findByRole("group", { name: "Code von ApproveOpportunity.cs" });
    expect(screen.queryByText(/Most/)).toBeNull();
    expect(line(21)).toContain("value.Value > limit");
    await click(/^Zeilen \d+ bis \d+ ausgeblendet \(unter der Klasse\)/);
    expect(screen.getByRole("group", { name: /^Code von/ })).toHaveTextContent(/Most.*Least/s);
    await click("Nur die Klasse zeigen");
    expect(screen.getByRole("group", { name: /^Code von/ })).not.toHaveTextContent(/Most|Least/);
});

test("without a PDB there are only the calls", async () => {
    const { start, click, world } = await openProject((demo) => {
        for (const path of [...demo.files.keys()]) if (path.endsWith(".pdb")) demo.files.delete(path);
    });
    const run = world.runs[1]!;
    const recording = JSON.parse(run.recording) as { events: unknown[][] };
    recording.events = recording.events.flatMap((event) => (event[0] === "c" ? [[event[0], 0, ...event.slice(2)]] : []));
    run.recording = JSON.stringify(recording);
    await start("Service contract");
    expect(screen.getByText(/keine PDB/)).toBeVisible();
    await click(/^Aufrufe an D365/);
    expect(details().getByText("Retrieve opportunity")).toBeVisible();
});

test("leads back to the start when somebody has taken the helper away", async () => {
    const { start, click, world } = await openProject();
    await start("Framework 2027");
    world.helper = null;
    await click("Starten");
    expect(await screen.findByRole("button", { name: "Helfer installieren" })).toBeVisible();
});
