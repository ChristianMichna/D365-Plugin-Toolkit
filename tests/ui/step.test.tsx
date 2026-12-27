import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { openProject, result, value } from "../support/openWindow";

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
    expect(gets().getByText("Target").nextElementSibling).toHaveTextContent("1 Spalte von dir, dazu Spalten von Dataverse");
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
    expect(value("context")).toMatch(/ownerid: systemuser 11111111-/);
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

test("the demo shows the number the user has entered, whatever it looks like", async () => {
    const { click, user, pickRecord, pickColumn } = await openStep();
    await pickRecord("Datensatz", "Fabrikam");
    await pickColumn(1, "telephone1");
    await user.type(screen.getByRole("textbox", { name: "telephone1" }), "030 12 34 56");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(value("context")).toMatch(/telephone1: "030 12 34 56"\n/);
    expect(result()).toHaveTextContent('telephone1"030123456"description"Phone was 089 55"');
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
    expect(screen.getByText(/ausgeschaltet/)).toBeVisible();
    await pickColumn(1, "revenue");
    expect(screen.getByText(/würde Dataverse diesen Step nicht aufrufen. Er hört nur auf: name, telephone1/)).toBeVisible();
    await pickColumn(1, "name");
    expect(screen.queryByText(/nicht aufrufen/)).toBeNull();
});

test("a step asks for no record of a new one, and for no new values of a deleted one", async () => {
    const { click, user, world, pickColumn, pickRecord } = await openStep((each) => {
        each.steps.push({
            ...each.steps[0]!,
            sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e2",
            sdkmessageid: { name: "Create" },
            stage: 40,
            mode: 1,
            sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [],
        });
    });
    await click(/^WatchAccount\s*Create/);
    expect(screen.queryByText("Datensatz")).toBeNull();
    expect(gets().getByText("Er läuft nicht später")).toBeVisible();
    expect(gets().getByText("Du")).toBeVisible();
    // Only a new record can still choose its id.
    await pickColumn(1, "accountid");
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

test.each([
    ["Delete", 10, null, "Du"],
    ["Delete", 20, null, "SYSTEM, wie in Dataverse"],
    ["Delete", 40, null, "SYSTEM, wie in Dataverse"],
    ["Delete", 40, "11111111-0000-4000-8000-000000000001", "Der Benutzer des Steps"],
    ["Create", 20, null, "Du"],
])("a step on %s in stage %i for the user %s runs as: %s", async (message, stage, user, expected) => {
    const { click } = await openStep((world) => {
        Object.assign(world.steps[1]!, { sdkmessageid: { name: message }, stage, _impersonatinguserid_value: user });
    });
    await click(new RegExp(`^WatchAccount\\s*${message}`));
    expect(gets().getByText("Benutzer").nextElementSibling).toHaveTextContent(expected);
});

test.each([
    [10, /fehlen Standardwerte/, /^0 Spalten$/],
    [20, /fehlen Besitzer, Status, Benutzer, Zeiten und Standardwerte/, /von dir, dazu Spalten von Dataverse$/],
    [40, /fehlen Standardwerte/, /von dir, dazu Spalten von Dataverse$/],
])("says what the target of a new record has and lacks in stage %i", async (stage, lacks, has) => {
    const { click } = await openStep((world) => Object.assign(world.steps[1]!, { sdkmessageid: { name: "Create" }, stage }));
    expect(gets().queryByText(/fehlen/)).toBeNull();
    await click(/^WatchAccount\s*Create/);
    expect(gets().getByText(lacks)).toBeVisible();
    expect(gets().getByText("Target").nextElementSibling).toHaveTextContent(has);
});

test("a step on another message gets inputs of the user", async () => {
    const { click, user, world } = await openStep((each) => {
        each.steps[1]!.sdkmessageid = { name: "Assign" };
    });
    await click(/^WatchAccount\s*Assign/);
    expect(gets().getByText(/Assign selbst führt das Tool nicht aus/)).toBeVisible();
    // Only the inputs of the user, and no record means no image.
    expect(gets().queryByText("Target")).toBeNull();
    expect(gets().getByText('PreImage "before"').nextElementSibling).toHaveTextContent("Fehlt");
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Reason");
    await user.type(screen.getByRole("textbox", { name: "Reason" }), "Urlaub");
    expect(gets().getByText("Reason").nextElementSibling).toHaveTextContent("Text");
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

test.each([
    ["DateOnly", "2027-01-31", "31.01.2027", "2027-06-30", "2027-06-30T00:00:00.000Z"],
    ["TimeZoneIndependent", "2027-01-31T14:00:00Z", "31.01.2027, 14:00", "2027-06-30T10:30", "2027-06-30T10:30:00.000Z"],
    // The tests run in Berlin.
    ["UserLocal", "2027-01-31T14:00:00Z", "31.01.2027, 15:00", "2027-06-30T10:30", "2027-06-30T08:30:00.000Z"],
])("a date of the kind %s stays the day the user means", async (behavior, now, shown, entered, sent) => {
    const { click, world, pickRecord, pickColumn } = await openStep((each) => {
        each.columns.account!.push("con_due");
        each.types.con_due = "DateTime";
        each.behaviors.con_due = behavior;
        each.tables.account!.rows[0]!.con_due = now;
    });
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "con_due");
    expect(await screen.findByRole("cell", { name: shown })).toBeVisible();
    fireEvent.change(screen.getByLabelText("con_due"), { target: { value: entered } });
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "con_due", type: "DateTime", value: sent }] }] }]);
});

test("a table without a record is not taken for an empty value", async () => {
    const { click, user, world, pickRecord, pickColumn } = await openStep((each) => {
        each.columns.account!.push("con_any");
        each.types.con_any = "Lookup";
    });
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "ownerid");
    await user.selectOptions(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" }), "team");
    await click("Probelauf starten");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    // Also where the metadata name none.
    await pickColumn(1, "con_any");
    await user.type(screen.getByRole("textbox", { name: "con_any: Tabelle (logischer Name)" }), "contact ");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    // Where there is only one table, nobody has chosen it.
    await pickColumn(1, "primarycontactid");
    await click("Probelauf starten");
    await screen.findByRole("status");
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "primarycontactid", value: null }] }] }]);
});

test("names the images the trial does not have", async () => {
    await openStep((world) => {
        world.steps[0]!.sdkmessageprocessingstepid_sdkmessageprocessingstepimage = [{ entityalias: "both", imagetype: 2, attributes: "name" }];
    });
    expect(gets().getByText('PreImage "both"').nextElementSibling).toHaveTextContent("1 Spalte");
    expect(gets().getByText('PostImage "both"').nextElementSibling).toHaveTextContent("Fehlt");
    expect(gets().getByText(/Dein Plugin findet sie nicht/)).toBeVisible();
});

test("a step that has changed since is known when the user comes back", async () => {
    const { click, world, pickRecord, pickColumn } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await pickColumn(1, "name");
    await click("Probelauf starten");
    await screen.findByRole("status");
    await click("Eingaben ändern");
    world.tables.account!.rows[0]!.name = "Contoso AG";
    fireEvent.focus(window);
    expect(await screen.findByRole("cell", { name: "Contoso AG" })).toBeVisible();
    await click("Probelauf starten");
    await screen.findByRole("status");
    world.steps[0]!.configuration = "Ring";
    fireEvent.focus(window);
    await waitFor(async () => {
        await click("Erneut starten");
        await waitFor(() => expect(world.asked.at(-1)).toMatchObject({ step: { configuration: "Ring" } }), { timeout: 200 });
    });
    // On another table the record and the columns of before mean nothing.
    await click("Eingaben ändern");
    world.steps[0]!.sdkmessagefilterid = { primaryobjecttypecode: "contact" };
    fireEvent.focus(window);
    expect(await screen.findByText("Update von contact, vor dem Speichern (PreOperation), synchron")).toBeVisible();
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
});

test("two steps on the same change are told apart", async () => {
    await openProject((world) => {
        world.steps[1] = { ...world.steps[0]!, sdkmessageprocessingstepid: world.steps[1]!.sdkmessageprocessingstepid, filteringattributes: "revenue" };
    });
    const steps = within(screen.getByRole("group", { name: "Plugin-Steps" })).getAllByRole("button");
    expect(steps[0]).toHaveAccessibleName(/PreOperation\s*name, telephone1$/);
    expect(steps[1]).toHaveAccessibleName(/PreOperation\s*revenue$/);
    await userEvent.click(steps[1]!);
    expect(gets().getByText("Hört auf").nextElementSibling).toHaveTextContent("revenue");
});
