import { screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { openProject } from "../support/openWindow";

/** A class that no Custom API calls. */
const withOwnClass = () => openProject((world) => world.classes["Contoso.Sales"]!.push("Contoso.Sales.Escalate"));

test("asks for what Dataverse needs before anything is sent", async () => {
    const { click, world } = await openProject();
    await click("Probelauf starten");
    expect(screen.getByText("Hier braucht Dataverse einen Wert.")).toBeVisible();
    expect(world.asked).toHaveLength(0);
});

test("finds the record by its name", async () => {
    const { click, user, world } = await openProject();
    await click(/^Target: Datensatz wählen/);
    await user.type(screen.getByRole("searchbox", { name: /^Target/ }), "service");
    await click(/^Service contract/);
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Bitte prüfen");
    await click("Probelauf starten");
    await screen.findByText("Ohne Fehler durchgelaufen");
    expect(world.asked).toMatchObject([
        {
            keep: false,
            inputs: [
                { name: "Target", value: "6f1c2a40-0000-4000-8000-000000009be3" },
                { name: "Comment", value: "Bitte prüfen" },
            ],
        },
    ]);
});

test("keeps data only after the user has confirmed it, and never by running again", async () => {
    const { click, user, pickRecord, world } = await openProject();
    await pickRecord("Target", "Service contract");
    await click(/^Daten behalten/);
    const start = screen.getByRole("button", { name: "Ausführen und Daten behalten" });
    expect(start).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /„Contoso“ dauerhaft ändern/ }));
    await user.click(start);
    expect(await screen.findByText("Daten behalten")).toBeVisible();
    expect(world.asked).toMatchObject([{ keep: true }]);
    expect(screen.queryByRole("button", { name: "Erneut starten" })).toBeNull();
    // The next run has to be confirmed anew.
    await click("Eingaben ändern");
    expect(screen.getByRole("button", { name: "Ausführen und Daten behalten" })).toBeDisabled();
});

test("a class without a Custom API gets inputs of the user, records with columns too", async () => {
    const { click, user, world } = await withOwnClass();
    await click(/^Escalate/);
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Target");
    await user.selectOptions(screen.getByRole("combobox", { name: "Typ 1" }), "Datensatz mit Spalten");
    await user.type(screen.getByRole("textbox", { name: "Target: Tabelle (logischer Name)" }), "account");
    await click("Spalte hinzufügen");
    await user.type(screen.getAllByRole("textbox", { name: "Name 1" })[1]!, "revenue");
    await user.selectOptions(screen.getAllByRole("combobox", { name: "Typ 1" })[1]!, "Betrag");
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "viel");
    await click("Probelauf starten");
    expect(screen.getByText(/ohne Tausenderpunkte/)).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "revenue" }));
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "1500,5");
    world.runs.push({ ...world.runs[0]!, className: "Contoso.Sales.Escalate", record: null });
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([
        { message: "Escalate", inputs: [{ name: "Target", type: "Entity", table: "account", items: [{ name: "revenue", type: "Money", value: "1500.5" }] }] },
    ]);
});

test("remembers what was entered for each class", async () => {
    const { click, user, pickRecord } = await openProject();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "bleibt");
    await click(/^PlanVisit/);
    await pickRecord("Account", "Fabrikam");
    await click(/^ApproveOpportunity/);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("bleibt");
    await click(/^PlanVisit/);
    expect(screen.getByRole("button", { name: "Account: Fabrikam" })).toBeVisible();
});

test("says why a run has no recording", async () => {
    const { host, pickRecord, click } = await openProject();
    host.actions.execute = () => Promise.reject(new Error("Principal user is missing prvCreatePluginAssembly privilege"));
    await pickRecord("Target", "Framework");
    await click("Probelauf starten");
    expect(await screen.findByText(/prvCreatePluginAssembly/)).toBeVisible();
});
