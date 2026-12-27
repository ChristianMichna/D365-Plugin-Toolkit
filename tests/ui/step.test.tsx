import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { bar, columns, details, inputs, openProject, result, value } from "../support/openWindow";

const CONTOSO = "6f1c2a40-0000-4000-8000-00000000acc0";

/** The inputs of the step that listens to a change of an account. */
async function openStep(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.choose(/^WatchAccount\s*Update/);
    return opened;
}

/** What the plug-in gets from Dataverse. */
const openFacts = ({ click }: Pick<Awaited<ReturnType<typeof openStep>>, "click">) => click(/^Läuft bei/);

test("shows what the plug-in has left as it was entered", async () => {
    const { change, run, pickRecord } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("telephone1", "040 7 7");
    await change("name", "Contoso AG");
    await run();
    expect(value("telephone1")).toBe('"040 7 7" → "04077"');
    expect(value("name")).toBe('"Contoso AG"');
    expect(details().getByText("wie von dir eingegeben")).toBeVisible();
});

test("tries a change of a record and shows what the plug-in makes of it", async () => {
    const opened = await openStep();
    const { change, run, world, pickRecord } = opened;
    // Nothing of a step can stay, so there is nothing to choose.
    expect(screen.queryByRole("checkbox", { name: "Daten behalten" })).toBeNull();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("telephone1", "040 7 7");
    // The one from the environment stands beside it.
    expect(inputs().getByText("030 99")).toBeVisible();
    await openFacts(opened);
    expect(bar().getByText("Target").nextElementSibling).toHaveTextContent("1 Spalte von dir, dazu Spalten von Dataverse");
    await run();
    expect(value("telephone1")).toBe('"040 7 7" → "04077"');
    expect(world.asked).toMatchObject([
        {
            message: "Update",
            keep: false,
            step: { stage: 20 },
            inputs: [{ name: "Target", table: "account", value: CONTOSO, items: [{ name: "telephone1", value: "040 7 7" }] }],
        },
    ]);
    // Everything is still there for the next try.
    expect(screen.getByRole("button", { name: "Datensatz: Contoso" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "telephone1" })).toHaveValue("040 7 7");
});

test("a lookup starts with the record it points to, and offers the tables it can point to", async () => {
    const { change, click, run, user, world, pickRecord } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("ownerid");
    expect(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" })).toHaveValue("systemuser");
    expect(screen.getByRole("button", { name: "ownerid: Anna Berger" })).toBeVisible();
    await user.selectOptions(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" }), "team");
    await user.selectOptions(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" }), "systemuser");
    await pickRecord("ownerid", "Ben Vogt");
    await run();
    await click("Variablen");
    expect(value("context")).toMatch(/ownerid: systemuser 11111111-/);
    expect(world.asked).toMatchObject([
        { inputs: [{ items: [{ name: "ownerid", type: "EntityReference", table: "systemuser", value: "11111111-0000-4000-8000-000000000002" }] }] },
    ]);
});

test("does not call a value empty when the record cannot be read", async () => {
    const { host, pickRecord } = await openStep();
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = (url) => (url.startsWith("accounts(") ? Promise.reject(new Error("No answer.")) : getJson(url));
    await pickRecord("Datensatz", "Contoso ?6f");
    expect(await inputs().findByText("No answer.")).toBeVisible();
    expect(await columns().findByRole("button", { name: /^telephone1/ })).toBeVisible();
    expect(columns().queryByText("Leer")).toBeNull();
});

test("an empty value empties the column", async () => {
    const { change, run, user, world, pickRecord } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    // First what the step listens to.
    await columns().findByRole("button", { name: /^name/ });
    expect(
        columns()
            .getAllByRole("button")
            .slice(0, 2)
            .map((each) => each.textContent),
    ).toEqual([expect.stringMatching(/^name.*Contoso$/), expect.stringMatching(/^telephone1.*030 99$/)]);
    await change("name");
    await user.clear(screen.getByRole("textbox", { name: "name" }));
    await run();
    expect(screen.getByText("Dein Code hat nichts verändert und nichts geschrieben.")).toBeVisible();
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "name", value: null }] }] }]);
});

test("the demo shows the number the user has entered, whatever it looks like", async () => {
    const { change, click, run, pickRecord } = await openStep();
    await pickRecord("Datensatz", "Fabrikam");
    await change("telephone1", "030 12 34 56");
    await run();
    expect(value("telephone1")).toContain('→ "030123456"');
    expect(value("description")).toBe('"Phone was 089 55"');
    await click("Variablen");
    expect(value("context")).toMatch(/telephone1: "030 12 34 56"\n/);
});

test("asks for the record and a column before anything is sent", async () => {
    const { change, click, user, world, pickRecord } = await openStep();
    await click("Starten");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    expect(screen.getByText("Wähle mindestens eine Spalte, die sich ändert.")).toBeVisible();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("revenue", "viel");
    expect(screen.getByText(/ohne Tausenderpunkte/)).toBeVisible();
    await user.keyboard("{Enter}");
    expect(world.asked).toEqual([]);
});

test("says when Dataverse would not call the step", async () => {
    const { change, pickRecord } = await openStep((world) => {
        world.steps[0]!.statecode = 1;
    });
    expect(screen.getByText(/ausgeschaltet/)).toBeVisible();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("revenue");
    expect(screen.getByText(/würde Dataverse diesen Step nicht aufrufen. Er hört nur auf: name, telephone1/)).toBeVisible();
    await change("name");
    expect(screen.queryByText(/nicht aufrufen/)).toBeNull();
});

test("a step asks for no record of a new one, and for no new values of a deleted one", async () => {
    const opened = await openStep((each) => {
        each.steps.push({
            ...each.steps[0]!,
            sdkmessageprocessingstepid: "6f1c2a40-0000-4000-8000-0000000057e2",
            sdkmessageid: { name: "Create" },
            stage: 40,
            mode: 1,
            sdkmessageprocessingstepid_sdkmessageprocessingstepimage: [],
        });
    });
    const { choose, change, run, world, pickRecord } = opened;
    await choose(/^WatchAccount\s*Create/);
    expect(screen.queryByRole("button", { name: /^Datensatz: / })).toBeNull();
    await openFacts(opened);
    expect(bar().getByText("Er läuft nicht später")).toBeVisible();
    expect(bar().getByText("Du")).toBeVisible();
    await change("name", "Neu");
    await run();
    await choose(/^WatchAccount\s*Delete/);
    await pickRecord("Datensatz", "Fabrikam");
    expect(screen.queryByRole("region", { name: "Alle Werte" })).toBeNull();
    await run();
    expect(result().getByRole("heading", { name: /^Absturz in Zeile/ })).toBeVisible();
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
    const opened = await openStep((world) => {
        Object.assign(world.steps[1]!, { sdkmessageid: { name: message }, stage, _impersonatinguserid_value: user });
    });
    await opened.choose(new RegExp(`^WatchAccount\\s*${message}`));
    await openFacts(opened);
    expect(bar().getByText("Benutzer").nextElementSibling).toHaveTextContent(expected);
});

test.each([
    [10, /fehlen Standardwerte/, /^0 Spalten$/],
    [20, /fehlen Besitzer, Status, Benutzer, Zeiten und Standardwerte/, /von dir, dazu Spalten von Dataverse$/],
    [40, /fehlen Standardwerte/, /von dir, dazu Spalten von Dataverse$/],
])("says what the target of a new record has and lacks in stage %i", async (stage, lacks, has) => {
    const opened = await openStep((world) => Object.assign(world.steps[1]!, { sdkmessageid: { name: "Create" }, stage }));
    await openFacts(opened);
    expect(bar().queryByText(/fehlen/)).toBeNull();
    await opened.choose(/^WatchAccount\s*Create/);
    expect(bar().getByText(lacks)).toBeVisible();
    expect(bar().getByText("Target").nextElementSibling).toHaveTextContent(has);
});

test("a step on another message gets inputs of the user", async () => {
    const opened = await openStep((each) => {
        each.steps[1]!.sdkmessageid = { name: "Assign" };
    });
    const { choose, click, run, user, world } = opened;
    await choose(/^WatchAccount\s*Assign/);
    await openFacts(opened);
    expect(bar().getByText(/Assign selbst führt das Tool nicht aus/)).toBeVisible();
    // Only the inputs of the user, and no record means no image.
    expect(bar().queryByText("Target")).toBeNull();
    expect(bar().getByText('PreImage "before"').nextElementSibling).toHaveTextContent("Fehlt");
    await click("Eingabe hinzufügen");
    await user.type(screen.getByRole("textbox", { name: "Name 1" }), "Reason");
    await user.type(screen.getByRole("textbox", { name: "Reason" }), "Urlaub");
    expect(bar().getByText("Reason").nextElementSibling).toHaveTextContent("Text");
    await run();
    expect(world.asked).toMatchObject([{ message: "Assign", inputs: [{ name: "Reason", value: "Urlaub" }] }]);
});

test("a step for every table cannot be started", async () => {
    const { click, world } = await openStep((world) => {
        world.steps[0]!.sdkmessagefilterid = null;
    });
    expect(screen.getByText(/für alle Tabellen registriert/)).toBeVisible();
    await click("Starten");
    expect(world.asked).toEqual([]);
});

test.each([
    ["DateOnly", "2027-01-31", "31.01.2027", "2027-06-30", "2027-06-30T00:00:00.000Z"],
    ["TimeZoneIndependent", "2027-01-31T14:00:00Z", "31.01.2027, 14:00", "2027-06-30T10:30", "2027-06-30T10:30:00.000Z"],
    // The tests run in Berlin.
    ["UserLocal", "2027-01-31T14:00:00Z", "31.01.2027, 15:00", "2027-06-30T10:30", "2027-06-30T08:30:00.000Z"],
])("a date of the kind %s stays the day the user means", async (behavior, now, shown, entered, sent) => {
    const { change, run, world, pickRecord } = await openStep((each) => {
        each.columns.account!.push("con_due");
        each.types.con_due = "DateTime";
        each.behaviors.con_due = behavior;
        each.tables.account!.rows[0]!.con_due = now;
    });
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("con_due");
    expect(inputs().getByText(shown)).toBeVisible();
    // It starts with the day it has.
    expect(screen.getByLabelText("con_due")).toHaveDisplayValue(now.replace(/T.*/, "") + entered.replace(/^[^T]*/, "").replace(/10:30/, shown.slice(-5)));
    fireEvent.change(screen.getByLabelText("con_due"), { target: { value: entered } });
    await run();
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "con_due", type: "DateTime", value: sent }] }] }]);
});

test("a table without a record is not taken for an empty value", async () => {
    const { change, click, run, user, world, pickRecord } = await openStep((each) => {
        each.columns.account!.push("con_any");
        each.types.con_any = "Lookup";
    });
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("ownerid");
    await user.selectOptions(screen.getByRole("combobox", { name: "ownerid: Tabelle wählen" }), "team");
    await click("Starten");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    await click("ownerid nicht ändern");
    // Also where the metadata name none.
    await change("con_any");
    await user.type(screen.getByRole("textbox", { name: "con_any: Tabelle (logischer Name)" }), "contact ");
    expect(screen.getByText("Wähle einen Datensatz oder gib seine vollständige Id ein.")).toBeVisible();
    await click("con_any nicht ändern");
    // Where there is only one table, nobody has chosen it.
    await change("primarycontactid");
    await run();
    expect(world.asked).toMatchObject([{ inputs: [{ items: [{ name: "primarycontactid", value: null }] }] }]);
});

test("names the images the trial does not have", async () => {
    const opened = await openStep((world) => {
        world.steps[0]!.sdkmessageprocessingstepid_sdkmessageprocessingstepimage = [{ entityalias: "both", imagetype: 2, attributes: "name" }];
    });
    await openFacts(opened);
    expect(bar().getByText('PreImage "both"').nextElementSibling).toHaveTextContent("1 Spalte");
    expect(bar().getByText('PostImage "both"').nextElementSibling).toHaveTextContent("Fehlt");
    expect(bar().getByText(/Dein Plugin findet sie nicht/)).toBeVisible();
});

test("a step that has changed since is known when the user comes back", async () => {
    const { change, run, world, pickRecord } = await openStep();
    await pickRecord("Datensatz", "Contoso ?6f");
    await change("name");
    await run();
    world.tables.account!.rows[0]!.name = "Contoso AG";
    fireEvent.focus(window);
    expect(await inputs().findByText("Contoso AG")).toBeVisible();
    // What the user has entered stays.
    expect(screen.getByRole("textbox", { name: "name" })).toHaveValue("Contoso");
    world.steps[0]!.configuration = "Ring";
    fireEvent.focus(window);
    await waitFor(async () => {
        await run();
        expect(world.asked.at(-1)).toMatchObject({ step: { configuration: "Ring" } });
    });
    // On another table the record and the columns of before mean nothing.
    world.steps[0]!.sdkmessagefilterid = { primaryobjecttypecode: "contact" };
    fireEvent.focus(window);
    expect(await bar().findByText("Läuft bei Update von contact, vor dem Speichern (PreOperation)")).toBeVisible();
    expect(screen.getByRole("button", { name: "Datensatz: Datensatz wählen" })).toBeVisible();
});

test("two steps on the same change are told apart", async () => {
    const opened = await openProject((world) => {
        world.steps[1] = { ...world.steps[0]!, sdkmessageprocessingstepid: world.steps[1]!.sdkmessageprocessingstepid, filteringattributes: "revenue" };
    });
    const steps = within(screen.getByRole("group", { name: "Plugin-Steps" })).getAllByRole("button");
    expect(steps[0]).toHaveAccessibleName(/PreOperation, name, telephone1/);
    expect(steps[1]).toHaveAccessibleName(/PreOperation, revenue/);
    await userEvent.click(steps[1]!);
    await openFacts(opened);
    expect(bar().getByText("Hört auf").nextElementSibling).toHaveTextContent("revenue");
});
