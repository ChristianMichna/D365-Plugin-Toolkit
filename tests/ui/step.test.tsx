import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { openProject, result } from "../support/openWindow";

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";

/** The form of the step that listens to a change of an account. */
async function openStep(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.click(/^WatchAccount\s*Update/);
    const pickColumn = async (row: number, name: string) => {
        await opened.click(new RegExp(`^Spalte ${row}: `));
        await opened.user.type(screen.getByRole("searchbox"), name);
        await opened.click(new RegExp(`^${name}`));
    };
    return { ...opened, pickColumn };
}

const gets = () => within(screen.getByRole("complementary", { name: "Was dein Plugin bekommt" }));

test("tries a change of a record and shows what the plug-in makes of it", async () => {
    const { click, user, world, pickRecord, pickColumn } = await openStep();
    expect(screen.getByText("Update von account, vor dem Speichern (PreOperation), synchron")).toBeVisible();
    // Nothing of a step can stay, so there is nothing to choose.
    expect(screen.queryByRole("button", { name: /^Daten behalten/ })).toBeNull();
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "telephone1");
    expect(await screen.findByRole("cell", { name: "030 99" })).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "telephone1" }), "040 7 7");
    expect(gets().getByText("1 Spalte")).toBeVisible();
    await click("Probelauf starten");
    expect(await screen.findByText("Das Plugin hat das Target verändert:")).toBeVisible();
    expect(result()).toHaveTextContent('telephone1"04077"');
    expect(world.asked).toMatchObject([
        {
            message: "Update",
            keep: false,
            step: { stage: 20 },
            inputs: [{ name: "Target", table: "account", value: CONTOSO, items: [{ name: "telephone1", value: "040 7 7" }] }],
        },
    ]);
    // Everything is still there for the next try.
    await click("Eingaben ändern");
    expect(screen.getByRole("button", { name: "Datensatz: Contoso" })).toBeVisible();
    expect(await screen.findByRole("textbox", { name: "telephone1" })).toHaveValue("040 7 7");
});

test("a lookup offers the tables it can point to", async () => {
    const { click, user, world, pickRecord, pickColumn } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "ownerid");
    expect(await screen.findByRole("cell", { name: "Anna Berger" })).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" }), "systemuser");
    await pickRecord("ownerid", "Ben Vogt");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([
        { inputs: [{ items: [{ name: "ownerid", type: "EntityReference", table: "systemuser", value: "11111111-0000-4000-8000-000000000002" }] }] },
    ]);
});

test("an empty value empties the column", async () => {
    const { click, world, pickRecord, pickColumn } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "name");
    await click("Spalte hinzufügen");
    // A column can only change once.
    await click("Spalte 2: Spalte wählen");
    expect(within(screen.getByRole("group", { name: "Auf diese hört der Step" })).getAllByRole("button")).toHaveLength(1);
    await click("Probelauf starten");
    expect(await screen.findByText("Das Plugin hat das Target nicht verändert.")).toBeVisible();
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "name", value: null }] }] }]);
});

test("asks for the record and a column before anything is sent", async () => {
    const { click, user, world, pickColumn } = await openStep();
    await screen.findByRole("button", { name: /^Spalte 1/ });
    await click("Probelauf starten");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    expect(screen.getByText("Wähle mindestens eine Spalte, die sich ändert.")).toBeVisible();
    await pickColumn(1, "revenue");
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "viel");
    expect(screen.getByText(/ohne Tausenderpunkte/)).toBeVisible();
    expect(world.asked).toEqual([]);
});

test("says when Dataverse would not call the step", async () => {
    const { pickColumn } = await openStep((world) => {
        world.steps[0]!.statecode = 1;
    });
    expect(gets().getByText(/ausgeschaltet/)).toBeVisible();
    await pickColumn(1, "revenue");
    expect(gets().getByText(/würde Dataverse diesen Step nicht aufrufen. Er hört nur auf: name, telephone1/)).toBeVisible();
    await pickColumn(1, "name");
    expect(gets().queryByText(/nicht aufrufen/)).toBeNull();
});

test("a new record has no id, and a deleted one no new values", async () => {
    const { click, user, world, pickColumn, pickRecord } = await openStep((each) => {
        each.steps.push({
            ...each.steps[0]!,
            sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e2",
            sdkmessageid: { name: "Create" },
            stage: 40,
            sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [],
        });
    });
    await click(/^WatchAccount\s*Create/);
    expect(screen.queryByText("Datensatz")).toBeNull();
    await pickColumn(1, "name");
    await user.type(screen.getByRole("textbox", { name: "name" }), "Neu");
    await click("Probelauf starten");
    expect(await screen.findByText("Was das Plugin gelesen und geschrieben hat, steht in der Zeitachse.")).toBeVisible();
    await click(/^WatchAccount\s*Delete/);
    expect(screen.queryByRole("button", { name: /^Spalte 1/ })).toBeNull();
    await pickRecord("Datensatz", "Fabrikam");
    await click("Probelauf starten");
    expect(await screen.findByRole("heading", { name: /^Absturz in Zeile/ })).toBeVisible();
    expect(world.asked).toMatchObject([
        { message: "Create", inputs: [{ type: "Entity", value: null, items: [{ name: "name", value: "Neu" }] }] },
        { message: "Delete", inputs: [{ type: "EntityReference", table: "account" }] },
    ]);
});

test("a step on another message gets inputs of the user", async () => {
    const { click, user, world } = await openStep((each) => {
        each.steps[1]!.sdkmessageid = { name: "Assign" };
    });
    await click(/^WatchAccount\s*Assign/);
    expect(gets().getByText(/Assign selbst führt das Tool nicht aus/)).toBeVisible();
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Reason");
    await user.type(screen.getByRole("textbox", { name: "Reason" }), "Urlaub");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([{ message: "Assign", inputs: [{ name: "Reason", value: "Urlaub" }] }]);
});

test("a step for every table cannot be started", async () => {
    await openStep((world) => {
        world.steps[0]!.sdkmessagefilterid = null;
    });
    expect(screen.getByText(/für alle Tabellen registriert/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Probelauf starten" })).toBeDisabled();
});
