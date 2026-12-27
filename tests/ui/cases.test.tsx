/** Test cases: inputs that are saved, and run again with every new build. */
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { correct } from "../../src/adapters/fake/demoWorld";
import { openProject, result } from "../support/openWindow";

type Opened = Awaited<ReturnType<typeof openProject>>;

const list = () => within(screen.getByRole("group", { name: "Testfälle" }));
const rowOf = (name: string) => list().getByRole("button", { name: new RegExp(`^${name}`) });
const box = () => within(screen.getByRole("region", { name: "Testfall" }));

const save = async ({ click, user }: Opened, name: string) => {
    await click("Als Testfall speichern");
    await user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), name);
    await click("Speichern");
    await screen.findByText(`Testfall „${name}“`);
};

test("runs all saved cases again with a new build, and says which ones still come out as expected", async () => {
    const opened = await openProject();
    const { start, click, world } = opened;
    await start("Service contract");
    await save(opened, "Umsatz über dem Limit");
    expect(rowOf("Umsatz über dem Limit")).toHaveTextContent("Wie erwartet");
    expect(box().getByText(/Erwartet: ApprovalCount = 2/)).toBeVisible();

    await click("Eingaben ändern");
    await start("Framework 2027");
    // An error is not what a new case expects, unless the user says so.
    await save(opened, "Umsatz fehlt");
    expect(box().getByText("Erwartet: kein Fehler")).toBeVisible();
    expect(rowOf("Umsatz fehlt")).toHaveTextContent(/Nicht wie erwartet: der Fehler/);
    expect(list().getByText("1 von 2 wie erwartet")).toBeVisible();

    correct(world);
    await click("Alle starten");
    await waitFor(() => expect(list().getByText("2 von 2 wie erwartet")).toBeVisible());
    expect(world.asked).toHaveLength(4);
    expect(world.asked).toEqual(world.asked.map(() => expect.objectContaining({ keep: false }) as unknown));
    // The run in view stays where it is.
    expect(result()).toHaveTextContent(/Absturz in Zeile 16/);

    for (const run of world.runs) run.recording = run.recording.replaceAll('"type":"int","text":"2"', '"type":"int","text":"3"');
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Umsatz über dem Limit")).toHaveTextContent(/^Umsatz über dem LimitNicht wie erwartet: ApprovalCount = 3/));
    await click(/^Umsatz über dem Limit/);
    expect(screen.getByRole("heading", { name: "ApproveOpportunity starten" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Target: Service contract" })).toBeVisible();
    await click("Lauf ansehen");
    expect(result()).toHaveTextContent("ApprovalCount3");
    await click("Ab jetzt dieses Ergebnis erwarten");
    await waitFor(() => expect(rowOf("Umsatz über dem Limit")).toHaveTextContent("Wie erwartet"));
});

test("keeps the cases on the computer, for this environment only", async () => {
    const opened = await openProject();
    await opened.pickRecord("Target", "Service contract");
    await save(opened, "Vertrag");
    expect(rowOf("Vertrag")).toHaveTextContent("Mit diesem Build noch nicht gelaufen");
    opened.host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" });
    await opened.click("Ordner wählen");
    expect(await screen.findByText(/^Noch keine\. Speichere/)).toBeVisible();
    opened.host.connect({ id: "other", address: "https://contoso.example", name: "Contoso", stage: "Dev" });
    await opened.click("Ordner wählen");
    await opened.click(/^Vertrag/);
    expect(screen.getByRole("button", { name: "Target: Service contract" })).toBeVisible();

    await opened.click("Löschen");
    await opened.click("Endgültig löschen");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Vertrag/ })).toBeNull());
});

test("expects a refusal when the user wants that, and what a step makes of its Target", async () => {
    const opened = await openProject();
    const { click, user, pickRecord, start } = opened;
    await start("Framework 2027");
    await click("Als Testfall speichern");
    await user.click(screen.getByRole("checkbox", { name: /Dieses Ergebnis jedes Mal erwarten: der Fehler/ }));
    await user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), "Lehnt ab{Enter}");
    await waitFor(() => expect(rowOf("Lehnt ab")).toHaveTextContent("Wie erwartet"));

    await click(/^WatchAccountUpdate/);
    await pickRecord("Datensatz", "Contoso ?6f");
    // Without a change there is nothing to run.
    expect(screen.queryByRole("region", { name: "Testfall" })).toBeNull();
    await click(/^Spalte 1: /);
    await user.type(screen.getByRole("searchbox"), "telephone1");
    await click(/^telephone1/);
    await user.type(await screen.findByRole("textbox", { name: "telephone1" }), "040 7 7");
    await click("Probelauf starten");
    await screen.findByRole("status");
    await click("Als Testfall speichern");
    expect(screen.getByRole("checkbox", { name: /telephone1 = "04077"/ })).toBeChecked();
});

test("says when a case cannot run any more or was not saved", async () => {
    const opened = await openProject();
    await opened.pickRecord("Target", "Service contract");
    await save(opened, "Vertrag");
    const { world, host, click } = opened;
    world.customApis[0]!.CustomAPIRequestParameters[1]!.isoptional = false;
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rowOf("Vertrag")).toHaveTextContent(/Eingaben passen nicht mehr/));
    world.customApis.shift();
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rowOf("Vertrag")).toHaveTextContent("Was er startet, gibt es nicht mehr."));
    await click("Alle starten");
    expect(world.asked).toHaveLength(0);

    host.localStore.set = () => Promise.reject(new Error("Disk full"));
    await click(/^PlanVisit/);
    await opened.pickRecord("Account", "Contoso ?6f");
    await click("Als Testfall speichern");
    await opened.user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), "Besuch{Enter}");
    expect(await screen.findByText("Disk full")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Name des Testfalls" })).toHaveValue("Besuch");
});
