/** Test cases: inputs that are saved, and run again with every new build. */
import { screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { correct, ROOT } from "../../src/adapters/fake/demoWorld";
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
    await waitFor(() => expect(rowOf("Umsatz über dem Limit")).toHaveTextContent(/^Umsatz über dem LimitNicht wie erwartet: ApprovalCount = 3 statt 2$/));
    await click(/^Umsatz über dem Limit/);
    expect(screen.getByRole("heading", { name: "ApproveOpportunity starten" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Target: Service contract" })).toBeVisible();
    await click("Lauf ansehen");
    expect(result()).toHaveTextContent("ApprovalCount3");
    await click("Ab jetzt dieses Ergebnis erwarten");
    await waitFor(() => expect(rowOf("Umsatz über dem Limit")).toHaveTextContent("Wie erwartet"));

    // The order of the columns does not count.
    for (const run of world.runs) run.recording = run.recording.replace(/(task)(\\n {2}subject: [^\n]*?")(\\n {2}regardingobjectid: \w+ [\w-]+)/g, "$1$3$2");
    expect(world.runs.some(({ recording }) => /task\\n {2}regardingobjectid/.test(recording))).toBe(true);
    await click("Alle starten");
    await waitFor(() => expect(world.asked).toHaveLength(8));
    await waitFor(() => expect(list().getByText("2 von 2 wie erwartet")).toBeVisible());

    // What the code writes counts as well.
    for (const run of world.runs) run.recording = run.recording.replaceAll("Approval 1: ", "Release 1: ");
    await click("Alle starten");
    await waitFor(() =>
        expect(rowOf("Umsatz über dem Limit")).toHaveTextContent(
            'Nicht wie erwartet: Create task: subject: "Release 1: Service contract" statt subject: "Approval 1: Service contract"',
        ),
    );
});

test("keeps the cases on the computer, for this environment only", async () => {
    const opened = await openProject();
    await opened.pickRecord("Target", "Service contract");
    await save(opened, "Vertrag");
    expect(rowOf("Vertrag")).toHaveTextContent("Mit diesem Build noch nicht gelaufen");
    opened.host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" });
    await opened.click("Ordner wählen");
    expect(await screen.findByText(/^Noch keine\. Speichere/)).toBeVisible();
    opened.host.connect({ id: "other", address: "https://Contoso.example/", name: "Contoso", stage: "Dev" });
    await opened.click("Ordner wählen");
    await opened.click(/^Vertrag/);
    expect(screen.getByRole("button", { name: "Target: Service contract" })).toBeVisible();

    await opened.click("Löschen: Vertrag");
    await opened.click("Endgültig löschen: Vertrag");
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

test("a case whose inputs do not fit any more can be corrected, and one without a target deleted", async () => {
    const opened = await openProject();
    const { world, click, user, pickRecord } = opened;
    await pickRecord("Target", "Service contract");
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "rush");
    await save(opened, "Eilig");
    const lookAgain = () => window.dispatchEvent(new Event("focus"));

    // Another case is the same without the value that is lost.
    await click(/^Eilig/);
    await user.clear(screen.getByRole("textbox", { name: "Comment" }));
    await save(opened, "Ohne Eile");

    // Its value would silently be left out.
    world.customApis[0]!.CustomAPIRequestParameters[1]!.uniquename = "Remark";
    lookAgain();
    await waitFor(() => expect(rowOf("Eilig")).toHaveTextContent(/Eingaben passen nicht mehr/));
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Ohne Eile")).toHaveTextContent("Wie erwartet"));
    expect(world.asked.splice(0)).toHaveLength(1);
    await click(/^Eilig/);
    expect(box().getByText("Testfall „Eilig“, mit anderen Eingaben")).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Remark" }), "rush");
    expect(box().getByText("Testfall „Eilig“, mit anderen Eingaben")).toBeVisible();
    await click("„Eilig“ auf diese Eingaben ändern");
    await waitFor(() => expect(rowOf("Eilig")).toHaveTextContent("Mit diesem Build noch nicht gelaufen"));
    await click("Löschen: Eilig");
    await user.tab();
    await click(/^Ohne Eile/);
    await click("Löschen: Ohne Eile");
    await click("Endgültig löschen: Ohne Eile");
    await waitFor(() => expect(list().queryByText("Ohne Eile")).toBeNull());

    // It finds the class again under another Custom API.
    world.customApis[0]!.uniquename = "con_Approve";
    lookAgain();
    await screen.findByText("con_Approve");
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Eilig")).toHaveTextContent("Wie erwartet"));
    expect(world.asked).toMatchObject([{ message: "con_Approve", inputs: [{ name: "Target" }, { name: "Remark", value: "rush" }] }]);

    world.classes["Contoso.Sales"]!.shift();
    correct(world);
    lookAgain();
    expect(await list().findByText("Was er startet, gibt es nicht mehr.")).toBeVisible();
    await click("Löschen: Eilig");
    await click("Endgültig löschen: Eilig");
    await waitFor(() => expect(list().queryByText("Eilig")).toBeNull());
});

test("warns when the code is newer than the build, and keeps the name when a case was not saved", async () => {
    const opened = await openProject();
    const { world, host, click, user, pickRecord, start } = opened;
    await start("Service contract");
    await save(opened, "Vertrag");
    // No line of it has run.
    world.files.get(`${ROOT}\\Sales\\WatchAccount.cs`)!.changedAt = Date.now();
    await click("Alle starten");
    expect(await list().findByText(/^Der Code wurde nach diesem Build geändert \(WatchAccount\.cs\)/)).toBeVisible();
    correct(world);
    await click("Alle starten");
    await waitFor(() => expect(list().queryByText(/^Der Code wurde nach diesem Build geändert/)).toBeNull());

    host.localStore.set = () => Promise.reject(new Error("Disk full"));
    await click(/^PlanVisit/);
    await pickRecord("Account", "Contoso ?6f");
    await click("Als Testfall speichern");
    await user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), "Vertrag");
    expect(screen.getByText("Es gibt schon einen Testfall mit diesem Namen.")).toBeVisible();
    await user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), " 2{Enter}");
    expect(await screen.findByText("Disk full")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Name des Testfalls" })).toHaveValue("Vertrag 2");
});

test("ids of new records and dates may be others in every run", async () => {
    const opened = await openProject();
    const { world, click, pickRecord } = opened;
    await click(/^PlanVisit/);
    await pickRecord("Account", "Contoso ?6f");
    await click("Probelauf starten");
    await screen.findByRole("status");
    await click("Als Testfall speichern");
    expect(screen.getByRole("checkbox", { name: /Visit = task neuer Datensatz task "Visit Contoso", Open = 0, 1 × Create task/ })).toBeChecked();
    await opened.user.type(screen.getByRole("textbox", { name: "Name des Testfalls" }), "Besuch{Enter}");
    for (const run of world.runs) run.recording = run.recording.replaceAll("c0a80000-", "c0a80009-").replaceAll("2027-01-08 UTC", "2027-02-01 09:30:00 UTC");
    await click("Alle starten");
    await waitFor(() => expect(list().getByText("1 von 1 wie erwartet")).toBeVisible());
    expect(world.asked).toHaveLength(2);
});

test("a case can be changed to the inputs of another run", async () => {
    const opened = await openProject();
    const { click, start } = opened;
    await start("Service contract");
    await save(opened, "Vertrag");
    await click("Eingaben ändern");
    await start("Framework 2027");
    await click("„Vertrag“ auf diese Eingaben ändern");
    await waitFor(() => expect(rowOf("Vertrag")).toHaveTextContent(/Nicht wie erwartet: der Fehler/));
    expect(list().getAllByRole("button", { name: /^Vertrag/ })).toHaveLength(1);
});

test("a try without a build says so until there is one", async () => {
    const opened = await openProject();
    const { world, click, pickRecord } = opened;
    await pickRecord("Target", "Service contract");
    await save(opened, "Vertrag");
    const dll = [...world.files].filter(([path]) => path.endsWith("Contoso.Sales.dll"));
    for (const [path] of dll) world.files.delete(path);
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Vertrag")).toHaveTextContent(/keinen Build/));
    for (const [path, file] of dll) world.files.set(path, { ...file, changedAt: Date.now() + 1000 });
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rowOf("Vertrag")).toHaveTextContent("Mit diesem Build noch nicht gelaufen"));
});

test("a result no longer counts when the step was registered in another way since", async () => {
    const opened = await openProject();
    const { world, click, user, pickRecord } = opened;
    await click(/^WatchAccountUpdate/);
    await pickRecord("Datensatz", "Contoso ?6f");
    await click(/^Spalte 1: /);
    await user.type(screen.getByRole("searchbox"), "telephone1");
    await click(/^telephone1/);
    await user.type(await screen.findByRole("textbox", { name: "telephone1" }), "040 7 7");
    await save(opened, "Telefon");
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Telefon")).toHaveTextContent("Wie erwartet"));
    world.steps[0]!.configuration = "strict";
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(rowOf("Telefon")).toHaveTextContent("Mit diesem Build noch nicht gelaufen"));
});

test("shows only where a long result begins to differ", async () => {
    const opened = await openProject();
    const { world, click, start } = opened;
    const change = (from: string, to: string) => {
        for (const run of world.runs) run.recording = run.recording.replaceAll(`"type":"int","text":"${from}"`, `"type":"int","text":"${to}"`);
    };
    const long = "x".repeat(3000);
    change("2", `${long}1${long}`);
    await start("Service contract");
    await save(opened, "Lang");
    change(`${long}1${long}`, `${long}2${long}`);
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Lang")).toHaveTextContent(/ApprovalCount = …x+2x+… statt …x+1x+…$/));
    expect(rowOf("Lang").textContent.length).toBeLessThan(400);
});

test("names the types of two values only when both have one", async () => {
    const opened = await openProject();
    const { world, click, start } = opened;
    const [number, choice, nothing] = ['"type":"int","text":"2"', '"type":"OptionSetValue","text":"2"', '"type":"","text":"null"'];
    const change = (from: string, to: string) => {
        for (const run of world.runs) run.recording = run.recording.replaceAll(from, to);
    };
    await start("Service contract");
    await save(opened, "Art");
    change(number, choice);
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Art")).toHaveTextContent(/ApprovalCount = 2 \(OptionSetValue\) statt 2 \(int\)$/));
    change(choice, nothing);
    await click("Alle starten");
    await waitFor(() => expect(rowOf("Art")).toHaveTextContent(/ApprovalCount = null statt 2$/));
});
