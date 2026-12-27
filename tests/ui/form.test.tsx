import { act, screen, waitForElementToBeRemoved } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { details, openProject, result, runs } from "../support/openWindow";

/** A class that no Custom API calls. */
const withOwnClass = () => openProject((world) => world.classes["Contoso.Sales"]!.push("Contoso.Sales.Escalate"));

test("asks for what Dataverse needs before anything is sent", async () => {
    const { click, world } = await openProject();
    await click("Starten");
    expect(screen.getByText("Hier braucht Dataverse einen Wert.")).toBeVisible();
    expect(world.asked).toHaveLength(0);
});

test("finds the record by its name", async () => {
    const { click, run, user, world } = await openProject();
    await click(/^Target: Datensatz wählen/);
    await user.type(screen.getByRole("searchbox", { name: /^Target/ }), "service");
    await click(/^Service contract/);
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Bitte prüfen");
    await run();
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
    const { click, user, pickRecord, run, world } = await openProject();
    await pickRecord("Target", "Service contract");
    await user.click(screen.getByRole("checkbox", { name: "Daten behalten" }));
    const start = () => screen.getByRole("button", { name: "Ausführen und Daten behalten" });
    expect(start()).toBeDisabled();
    // Neither with the keyboard.
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "{Enter}");
    expect(world.asked).toEqual([]);
    await user.click(screen.getByRole("checkbox", { name: /„Contoso“ dauerhaft ändern/ }));
    await run();
    expect(result().getByText("Was dein Code geschrieben hat, bleibt in D365.")).toBeVisible();
    expect(result().queryByText(/zurückgerollt/)).toBeNull();
    expect(world.asked).toMatchObject([{ keep: true }]);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await user.click(details().getAllByRole("button", { name: "In D365 öffnen" })[0]!);
    expect(open.mock.calls[0]?.[0]).toMatch(/&etn=task&id=[\da-f-]{36}$/);
    // The next one has to be confirmed anew.
    expect(start()).toBeDisabled();
    // Its inputs come back for a trial, and the button says so.
    await click("Frühere Läufe");
    await user.click(runs()[0]!);
    expect(screen.getByRole("checkbox", { name: "Daten behalten" })).not.toBeChecked();
    await run();
    expect(result().getByText(/alles zurückgerollt/)).toBeVisible();
    expect(world.asked).toMatchObject([{ keep: true }, { keep: false }]);
    expect(details().queryByRole("button", { name: "In D365 öffnen" })).toBeNull();
});

test("Enter in a field starts the run, and with Shift it makes a new line", async () => {
    const { user, pickRecord, world } = await openProject();
    await pickRecord("Target", "Service contract");
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "a{Shift>}{Enter}{/Shift}b{Enter}");
    await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" });
    expect(world.asked).toMatchObject([{ inputs: [{}, { value: "a\nb" }] }]);
});

test("a class without a Custom API gets inputs of the user, records with columns too", async () => {
    const { choose, click, run, user, world } = await withOwnClass();
    await choose(/^Escalate/);
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Custom API oder andere Nachricht");
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Target");
    await user.selectOptions(screen.getByRole("combobox", { name: "Typ 1" }), "Datensatz mit Spalten");
    await user.type(screen.getByRole("textbox", { name: "Target: Tabelle (logischer Name)" }), "account");
    await click("Spalte hinzufügen");
    await user.type(screen.getAllByRole("textbox", { name: "Name 1" })[1]!, "revenue");
    await user.selectOptions(screen.getAllByRole("combobox", { name: "Typ 1" })[1]!, "Betrag");
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "viel");
    await click("Starten");
    expect(screen.getByText(/ohne Tausenderpunkte/)).toBeVisible();
    await user.clear(screen.getByRole("textbox", { name: "revenue" }));
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "1500,5");
    world.runs.push({ ...world.runs[0]!, className: "Contoso.Sales.Escalate", record: null });
    await run();
    expect(world.asked).toMatchObject([
        { message: "Escalate", inputs: [{ name: "Target", type: "Entity", table: "account", items: [{ name: "revenue", type: "Money", value: "1500.5" }] }] },
    ]);
});

test("remembers what was entered for each class", async () => {
    const { choose, user, pickRecord } = await openProject();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "bleibt");
    await choose(/^PlanVisit/);
    await pickRecord("Account", "Fabrikam");
    await choose(/^ApproveOpportunity/);
    expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("bleibt");
    await choose(/^PlanVisit/);
    expect(screen.getByRole("button", { name: "Account: Fabrikam" })).toBeVisible();
});

test("says why a run has no recording", async () => {
    const { host, pickRecord, click } = await openProject();
    host.actions.execute = () => Promise.reject(new Error("Principal user is missing prvCreatePluginAssembly privilege"));
    await pickRecord("Target", "Framework");
    await click("Starten");
    expect(await screen.findByText(/prvCreatePluginAssembly/)).toBeVisible();
});

test("a failed run that kept its data has to be confirmed anew", async () => {
    const { host, user, pickRecord, click } = await openProject();
    host.actions.execute = () => Promise.reject(new Error("no answer"));
    await pickRecord("Target", "Framework");
    await user.click(screen.getByRole("checkbox", { name: "Daten behalten" }));
    await user.click(screen.getByRole("checkbox", { name: /dauerhaft/ }));
    await click("Ausführen und Daten behalten");
    expect(await screen.findByText("no answer")).toBeVisible();
    expect(screen.getByText(/können seine Daten in der Umgebung sein/)).toBeVisible();
    expect(screen.getByRole("checkbox", { name: /dauerhaft/ })).not.toBeChecked();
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
    const { choose, pickRecord, run, world } = await openProject((each) =>
        each.customApis.push({ ...each.customApis[0]!, uniquename: "con_RejectOpportunity", displayname: "Reject opportunity" }),
    );
    await choose(/con_RejectOpportunity/);
    expect(screen.getByText(/aus der Custom API con_RejectOpportunity/)).toBeVisible();
    await pickRecord("Target", "Framework");
    await run();
    expect(world.asked).toMatchObject([{ message: "con_RejectOpportunity" }]);
});

test("what was entered for a class stays with its name when it gets a Custom API", async () => {
    const { choose, click, user, world } = await withOwnClass();
    await choose(/^Escalate/);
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
    expect(screen.getByRole("heading", { name: "Escalate" })).toBeVisible();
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

test("an earlier run brings its inputs back", async () => {
    const { click, start, user } = await openProject();
    await start("Framework 2027");
    await start("Service contract");
    await click("Frühere Läufe");
    await user.click(screen.getByRole("button", { name: /^Absturz in Zeile 16/ }));
    expect(screen.getByRole("button", { name: "Target: Framework 2027" })).toBeVisible();
    expect(result().getByRole("heading")).toHaveTextContent(/^Absturz in Zeile 16/);
});
