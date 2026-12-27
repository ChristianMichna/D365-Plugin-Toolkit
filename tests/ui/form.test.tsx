import { act, screen, within, waitForElementToBeRemoved } from "@testing-library/react";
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
    // The next one has to be confirmed anew.
    await click("Eingaben ändern");
    expect(screen.getByRole("button", { name: "Ausführen und Daten behalten" })).toBeDisabled();
    // The same inputs again are a trial, and the button says so.
    const kept = () => within(screen.getByRole("group", { name: "Läufe" })).getAllByRole("button", { name: /Daten behalten/ });
    await user.click(kept()[0]!);
    expect(screen.queryByRole("button", { name: "Erneut starten" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mit Haltepunkten starten" })).toBeEnabled();
    await click("Probelauf starten");
    expect(await screen.findByText("Alles zurückgerollt")).toBeVisible();
    expect(world.asked).toMatchObject([{ keep: true }, { keep: false }]);
    await user.click(kept()[0]!);
    await click("Mit Haltepunkten starten");
    await screen.findByRole("heading", { name: /^Angehalten/ });
    await click(/^Beenden/);
    expect(kept()).toHaveLength(1);
});

test("a class without a Custom API gets inputs of the user, records with columns too", async () => {
    const { click, user, world } = await withOwnClass();
    await click(/^Escalate/);
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Custom API oder andere Nachricht");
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

test("a failed run that kept its data has to be confirmed anew", async () => {
    const { host, user, pickRecord, click } = await openProject();
    host.actions.execute = () => Promise.reject(new Error("no answer"));
    await pickRecord("Target", "Framework");
    await click(/^Daten behalten/);
    await user.click(screen.getByRole("checkbox"));
    await click("Ausführen und Daten behalten");
    expect(await screen.findByText("no answer")).toBeVisible();
    expect(screen.getByText(/können seine Daten in der Umgebung sein/)).toBeVisible();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
});

test("Enter in the search for a record starts nothing", async () => {
    const { click, user, pickRecord, world } = await openProject();
    await pickRecord("Target", "Framework 2027");
    await click(/^Target: Framework/);
    await user.type(screen.getByRole("searchbox"), "service{Enter}");
    // By the keyboard to the record that was found.
    await waitForElementToBeRemoved(() => screen.queryByRole("button", { name: /^Framework 2027/ }));
    await screen.findByRole("button", { name: /^Service contract/ });
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Target: Service contract" })).toBeVisible();
    expect(world.asked).toHaveLength(0);
});

test("a class behind two Custom APIs is run for the one the user has chosen", async () => {
    const { click, pickRecord, world } = await openProject((each) =>
        each.customApis.push({ ...each.customApis[0]!, uniquename: "con_RejectOpportunity", displayname: "Reject opportunity" }),
    );
    await click(/con_RejectOpportunity$/);
    expect(screen.getByText(/aus der Custom API con_RejectOpportunity/)).toBeVisible();
    expect(screen.getAllByRole("button", { pressed: true, name: /con_/ })).toHaveLength(1);
    await pickRecord("Target", "Framework");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([{ message: "con_RejectOpportunity" }]);
});

test("what was entered for a class stays with its name when it gets a Custom API", async () => {
    const { click, user, world } = await withOwnClass();
    await click(/^Escalate/);
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Custom API oder andere Nachricht");
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Comment");
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "hi");
    world.customApis.push({
        ...world.customApis[0]!,
        uniquename: "con_Escalate",
        PluginTypeId: { typename: "Contoso.Sales.Escalate", assemblyname: "Contoso.Sales" },
    });
    // Built again as well.
    world.files.get("C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462\\Contoso.Sales.dll")!.changedAt += 1;
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("button", { name: "Target: Datensatz wählen" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Escalate starten" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "!");
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("hi!");
});

test("each search for a record shows only what it has found itself", async () => {
    const { click } = await openProject((world) =>
        world.customApis[0]!.CustomAPIRequestParameters.push({
            uniquename: "Customer",
            displayname: "Customer",
            type: 5,
            isoptional: true,
            logicalentityname: "account",
        }),
    );
    await click(/^Target: Datensatz/);
    await screen.findByRole("button", { name: /^Framework 2027/ });
    await click(/^Customer: Datensatz/);
    await screen.findByRole("button", { name: /^Fabrikam/ });
    expect(screen.getByRole("button", { name: /^Framework 2027/ })).toBeVisible();
});

test("the inputs of an earlier run can be changed", async () => {
    const { click, start } = await openProject();
    await start("Framework 2027");
    await click("Eingaben ändern");
    await click(/^Target: Framework/);
    await click(/^Service contract/);
    await click("Probelauf starten");
    await screen.findByText("Ohne Fehler durchgelaufen");
    await click(/^ApproveOpportunity.*Zeile 16/);
    await click("Eingaben ändern");
    expect(screen.getByRole("button", { name: "Target: Framework 2027" })).toBeVisible();
});
