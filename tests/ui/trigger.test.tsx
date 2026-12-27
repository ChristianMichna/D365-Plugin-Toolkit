import { screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { HELPER_VERSION } from "../../src/core/helper";
import { bar, columns, inputs, openProject, openWindow, value } from "../support/openWindow";

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";
const NO_RECORD = "Wähle einen Datensatz oder gib seine vollständige Id ein.";

/** The form of a class that no step and no Custom API calls. */
async function openClass(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.choose(/^CleanPhone/);
    const pickTable = async (name: string) => {
        if (!screen.queryByRole("button", { name: /^Tabelle: / })) await opened.click(/^Läuft bei/);
        await opened.click(/^Tabelle: /);
        await opened.user.type(screen.getByRole("searchbox", { name: /^Tabelle/ }), name);
        await opened.click(new RegExp(`^${name}`));
    };
    return { ...opened, pickTable };
}

test("asks what a class without a step is for, and runs it as if it were registered", async () => {
    const { click, change, run, world, pickTable, pickRecord } = await openClass();
    expect(bar().getByText("Noch nicht registriert in „Contoso“")).toBeVisible();
    // Without a record the plug-in would only find that its Target is missing.
    await click("Starten");
    expect(screen.getByText("Wähle die Tabelle, für die dein Plugin gedacht ist.")).toBeVisible();
    await pickTable("Account");
    expect(bar().getByRole("button", { name: "Läuft bei Update von account, vor dem Speichern (PreOperation)" })).toBeVisible();
    await click("Starten");
    expect(screen.getByText(NO_RECORD)).toBeVisible();
    expect(world.asked).toEqual([]);

    await pickRecord("Datensatz", "Contoso ?6f");
    expect(await columns().findByText("030 99")).toBeVisible();
    await change("telephone1", "0176 / 9");
    await run();
    expect(value("telephone1")).toBe('"0176 / 9" → "+491769"');
    expect(world.asked).toMatchObject([
        {
            className: "Contoso.Sales.CleanPhone",
            message: "Update",
            keep: false,
            step: { id: null, message: "Update", table: "account", stage: 20 },
            inputs: [{ name: "Target", table: "account", value: CONTOSO, items: [{ name: "telephone1", value: "0176 / 9" }] }],
        },
    ]);
    await run();
    expect(world.asked[1]).toEqual(world.asked[0]);
    // What came of these inputs is known here, too.
    await click("Diese merken");
    expect(screen.getByRole("checkbox", { name: /telephone1 = "\+491769"/ })).toBeVisible();
});

test("the user says for which change and when it runs, and another table starts anew", async () => {
    const { change, run, user, world, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickTable("Contact");
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Create");
    expect(screen.queryByRole("button", { name: /^Datensatz: / })).toBeNull();
    await user.selectOptions(screen.getByRole("combobox", { name: "Zeitpunkt" }), "Nach dem Speichern (PostOperation)");
    await change("lastname", "Lang");
    await run();
    expect(world.asked).toMatchObject([
        { message: "Create", step: { table: "contact", stage: 40 }, inputs: [{ value: null, table: "contact", items: [{ name: "lastname", value: "Lang" }] }] },
    ]);
});

test("the values of the record are searched, and those nobody can change are only shown", async () => {
    const { change, user, pickTable, pickRecord } = await openClass((world) => {
        world.tables.account!.rows[0]!.createdon = "2027-01-01T10:00:00Z";
    });
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    expect(await columns().findByText("Anna Berger")).toBeVisible();
    expect(columns().getByRole("button", { name: /^primarycontactid\s*Leer/ })).toBeVisible();
    expect(columns().getByText("createdon")).toBeVisible();
    expect(columns().queryByRole("button", { name: /^createdon/ })).toBeNull();
    await user.type(columns().getByRole("searchbox"), "berg");
    expect(columns().getByText("ownerid")).toBeVisible();
    expect(columns().queryByText("telephone1")).toBeNull();
    // It moves to the changes, with the value it has. The user can take it back.
    await change("ownerid");
    expect(columns().queryByText("ownerid")).toBeNull();
    expect(screen.getByRole("button", { name: "ownerid: Anna Berger" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "ownerid nicht ändern" }));
    expect(columns().getByText("ownerid")).toBeVisible();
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

test("saved inputs of a class go on after its step is registered, and so does what was entered", async () => {
    const { choose, change, click, user, world, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("telephone1", "0900 1");
    await click("Diese merken");
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Teure Nummer");
    await click("Merken");
    const cases = () => within(screen.getByRole("region", { name: "Gemerkte Eingaben" }));
    // The class is found again without a step.
    await choose(/^PlanVisit/);
    await user.click(cases().getByRole("button", { name: /^Teure Nummer/ }));
    expect(screen.getByRole("textbox", { name: "telephone1" })).toHaveValue("0900 1");
    await click("Alle prüfen");
    await expect.poll(() => world.asked).toHaveLength(1);
    expect(world.asked).toMatchObject([{ step: { id: null, stage: 20 } }]);
    await user.type(screen.getByRole("textbox", { name: "telephone1" }), "2");

    // Not where the user has said it, but it is the same change.
    const registered = { ...world.steps[0]!, sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e9", name: "Clean", stage: 40 };
    world.steps.push({ ...registered, plugintypeid: { typename: "Contoso.Sales.CleanPhone", assemblyname: "Contoso.Sales" } });
    window.dispatchEvent(new Event("focus"));
    await bar().findByRole("button", { name: /PostOperation/ });
    expect(bar().queryByText(/Noch nicht registriert/)).toBeNull();
    expect(screen.getByRole("button", { name: "Datensatz: Contoso" })).toBeVisible();
    expect(await inputs().findByRole("textbox", { name: "telephone1" })).toHaveValue("0900 12");
    await click("Alle prüfen");
    await expect.poll(() => world.asked).toHaveLength(2);
    expect(world.asked[1]).toMatchObject({ step: { id: registered.sdkmessageprocessingstepid, stage: 40 } });
});

test("what was entered for a change of a record does not go into a new one, nor into deleting it", async () => {
    const { change, click, run, user, world, pickTable, pickRecord } = await openClass();
    const setMessage = async (message: string) => user.selectOptions(await screen.findByRole("combobox", { name: "Bei" }), message);
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("revenue", "viel");
    await click(/^Läuft bei/);
    await setMessage("Delete");
    // Its columns do not matter any more, so nothing can be wrong with them.
    expect(screen.getByRole("button", { name: "Diese merken" })).toBeVisible();
    await setMessage("Create");
    // Only a new record can still choose its id.
    expect(await columns().findByRole("button", { name: /^accountid/ })).toBeVisible();
    await change("name", "Neu");
    await run();
    expect(world.asked).toMatchObject([{ message: "Create", inputs: [{ value: null, items: [{ name: "name", value: "Neu" }] }] }]);
    // Some columns can only be set in a new record.
    await setMessage("Update");
    expect(screen.queryByRole("textbox", { name: "name" })).toBeNull();
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
});

test("says why the values of a record are missing", async () => {
    const { host, pickTable, pickRecord } = await openClass();
    await pickTable("Account");
    await pickRecord("Datensatz", "Contoso ?6f");
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = (url) => (/^accounts\(/.test(url) ? Promise.reject(new Error("503")) : getJson(url));
    await pickRecord("Datensatz", "Fabrikam");
    expect(await screen.findByText("503")).toBeVisible();
});

test("does not say that nothing calls a class while nobody knows it", async () => {
    const { host, click } = openWindow((world) => (world.helper = HELPER_VERSION));
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = (url) => (url.startsWith("sdkmessageprocessingsteps") ? Promise.reject(new Error("503")) : getJson(url));
    await click("Ordner wählen");
    expect(await screen.findByText("503")).toBeVisible();
    expect(bar().getByRole("heading", { name: "ApproveOpportunity" })).toBeVisible();
    expect(bar().queryByText(/Noch nicht registriert/)).toBeNull();
});
