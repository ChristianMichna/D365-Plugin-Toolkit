import { screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { openProject, result } from "../support/openWindow";

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const NO_RECORD = "Wähle einen Datensatz oder gib seine vollständige Id ein.";

/** The form of a class that no step and no Custom API calls. */
async function openClass(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.click(/^CleanPhone/);
    const pickTable = async (name: string) => {
        await opened.click(/^Tabelle: /);
        await opened.user.type(screen.getByRole("searchbox", { name: /^Tabelle/ }), name);
        await opened.click(new RegExp(`^${name}`));
    };
    return { ...opened, pickTable };
}

const recordPanel = () => within(screen.getByRole("complementary", { name: "Datensatz" }));

test("asks what a class without a step is for, and runs it as if it were registered", async () => {
    const { click, user, world, pickTable, pickRecord } = await openClass();
    expect(within(screen.getByRole("group", { name: "Noch nicht registriert" })).getAllByRole("button")).toHaveLength(1);
    // Without a record the plug-in would only find that its Target is missing.
    await click("Probelauf starten");
    expect(screen.getByText("Wähle die Tabelle, für die dein Plugin gedacht ist.")).toBeVisible();
    await pickTable("Account");
    await click("Probelauf starten");
    expect(screen.getByText(NO_RECORD)).toBeVisible();
    expect(world.asked).toEqual([]);

    await pickRecord("Datensatz", "Contoso ?6f");
    expect(await recordPanel().findByText("030 99")).toBeVisible();
    await user.click(recordPanel().getByRole("button", { name: /^telephone1/ }));
    await user.type(screen.getByRole("textbox", { name: "telephone1" }), "0176 / 9");
    await click("Probelauf starten");
    expect(await screen.findByText("Das Plugin hat das Target verändert:")).toBeVisible();
    expect(result()).toHaveTextContent('telephone1"+491769"');
    expect(world.asked).toMatchObject([
        {
            className: "Contoso.Sales.CleanPhone",
            message: "Update",
            keep: false,
            step: { id: null, message: "Update", table: "account", stage: 20 },
            inputs: [{ name: "Target", table: "account", value: CONTOSO, items: [{ name: "telephone1", value: "0176 / 9" }] }],
        },
    ]);
    await click("Erneut starten");
    await expect.poll(() => world.asked).toHaveLength(2);
    expect(world.asked[1]).toEqual(world.asked[0]);
    await click("Eingaben ändern");
    expect(await screen.findByRole("button", { name: "Tabelle: Account (account)" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Datensatz: Contoso" })).toBeVisible();
    expect(await screen.findByRole("textbox", { name: "telephone1" })).toHaveValue("0176 / 9");
    // What came of these inputs is known here, too.
    await click("Als Testfall speichern");
    expect(screen.getByRole("checkbox", { name: /telephone1 = "\+491769"/ })).toBeVisible();
});

test("the user says for which change and when it runs, and another table starts anew", async () => {
    const { click, user, world, pickTable, pickRecord, pickColumn } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickTable("Contact");
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Create");
    expect(screen.queryByRole("button", { name: /^Datensatz: / })).toBeNull();
    await user.selectOptions(screen.getByRole("combobox", { name: "Zeitpunkt" }), "Nach dem Speichern (PostOperation)");
    await pickColumn(1, "lastname");
    await user.type(screen.getByRole("textbox", { name: "lastname" }), "Lang");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([
        { message: "Create", step: { table: "contact", stage: 40 }, inputs: [{ value: null, table: "contact", items: [{ name: "lastname", value: "Lang" }] }] },
    ]);
});

test("the values of the record are searched, and those nobody can change are only shown", async () => {
    const { user, pickTable, pickRecord } = await openClass((world) => {
        world.tables.account!.rows[0]!.createdon = "2027-01-01T10:00:00Z";
    });
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    expect(await recordPanel().findByText("Anna Berger")).toBeVisible();
    // Empty ones are left out.
    expect(recordPanel().queryByText("primarycontactid")).toBeNull();
    expect(recordPanel().getByText("createdon")).toBeVisible();
    expect(recordPanel().queryByRole("button", { name: /^createdon/ })).toBeNull();
    await user.type(recordPanel().getByRole("searchbox"), "berg");
    expect(recordPanel().getByText("ownerid")).toBeVisible();
    expect(recordPanel().queryByText("telephone1")).toBeNull();
    // One that is among the changes already is not added twice.
    await user.click(recordPanel().getByRole("button", { name: /^ownerid/ }));
    await user.click(recordPanel().getByRole("button", { name: /^ownerid/ }));
    expect(screen.getAllByRole("button", { name: /^Spalte \d: / })).toHaveLength(1);
});

test("opens the record in the app", async () => {
    const { click, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    expect(screen.queryByRole("button", { name: "In D365 öffnen" })).toBeNull();
    await pickRecord("Datensatz", "Contoso ?6f");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await click("In D365 öffnen");
    expect(open.mock.calls).toEqual([[`https://contoso.example/main.aspx?pagetype=entityrecord&etn=account&id=${CONTOSO}`, "_blank", "noopener"]]);
});

test("a test case of a class goes on after its step is registered", async () => {
    const { click, user, world, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await user.click(await recordPanel().findByRole("button", { name: /^telephone1/ }));
    await user.type(screen.getByRole("textbox", { name: "telephone1" }), "0900 1");
    await click("Als Testfall speichern");
    await user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), "Teure Nummer");
    await click("Speichern");
    const cases = () => within(screen.getByRole("group", { name: "Testfälle" }));
    // The class is found again without a step.
    await click(/^PlanVisit/);
    await user.click(cases().getByRole("button", { name: /^Teure Nummer/ }));
    expect(screen.getByRole("textbox", { name: "telephone1" })).toHaveValue("0900 1");
    await click("Alle starten");
    await expect.poll(() => world.asked).toHaveLength(1);
    expect(world.asked).toMatchObject([{ step: { id: null, stage: 20 } }]);

    const registered = { ...world.steps[0]!, sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e9", name: "Clean" };
    world.steps.push({ ...registered, plugintypeid: { typename: "Contoso.Sales.CleanPhone", assemblyname: "Contoso.Sales" } });
    window.dispatchEvent(new Event("focus"));
    await screen.findByRole("button", { name: /^CleanPhone\s*Update von account/ });
    await click("Alle starten");
    await expect.poll(() => world.asked).toHaveLength(2);
    expect(world.asked[1]).toMatchObject({ step: { id: registered.sdkmessageprocessingstepid } });
});

test("what was entered for a change of a record does not go into a new one, nor into deleting it", async () => {
    const { click, user, world, pickTable, pickRecord, pickColumn } = await openClass();
    const setMessage = (message: string) => user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), message);
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "revenue");
    await user.type(screen.getByRole("textbox", { name: "revenue" }), "viel");
    await setMessage("Delete");
    // Its columns do not matter any more, so nothing can be wrong with them.
    expect(screen.getByRole("button", { name: "Als Testfall speichern" })).toBeVisible();
    await setMessage("Create");
    await pickColumn(1, "accountid");
    await pickColumn(1, "name");
    await user.type(screen.getByRole("textbox", { name: "name" }), "Neu");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([{ message: "Create", inputs: [{ value: null, items: [{ name: "name", value: "Neu" }] }] }]);
    // Some columns can only be set in a new record.
    await click("Eingaben ändern");
    await setMessage("Update");
    expect(screen.queryByRole("textbox", { name: "name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
});

test("says why the values of a record are missing, also beside what the plug-in gets", async () => {
    const { click, host, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await click("Was dein Plugin bekommt");
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = (url) => (/^accounts\(/.test(url) ? Promise.reject(new Error("503")) : getJson(url));
    await pickRecord("Datensatz", "Fabrikam");
    expect(await screen.findByText("503")).toBeVisible();
});
