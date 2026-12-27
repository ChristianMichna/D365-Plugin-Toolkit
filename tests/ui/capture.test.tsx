import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { click as clickInApp, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { App } from "../../src/ui/App";
import { openProject, result } from "../support/openWindow";

const STEP = "6f1c2a40-0000-4000-8000-0000000057e0";
/** The window looks every two seconds. */
const SOON = { timeout: 5000 };

async function openWaiting(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.click(/^WatchAccount\s*Update/);
    await opened.click(/^Auf einen echten Klick warten/);
    expect(await screen.findByText("Noch keine.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Probelauf starten" })).toBeDisabled();
    await opened.click("Auf den nächsten Aufruf warten");
    expect(await screen.findByText(/^Das Tool wartet\./)).toBeVisible();
    return opened;
}

test("runs the new code with the next real call, as often as the user wants", async () => {
    const { world, click } = await openWaiting();
    clickInApp(world, STEP, "The phone number is not complete.");
    expect(await screen.findByRole("button", { name: /The phone number is not complete\./, pressed: true }, SOON)).toBeVisible();
    expect(screen.getByRole("complementary", { name: "Was dein Plugin bekommt" })).toHaveTextContent("Dasselbe wie beim echten Aufruf");
    // Its inputs are not known to the window, so there is nothing to save.
    expect(screen.queryByRole("button", { name: "Als Testfall speichern" })).toBeNull();
    expect(await screen.findByText("Das Plug-in-Ablaufprotokoll ist wieder so eingestellt wie vorher.")).toBeVisible();
    expect(world.plugintracelogsetting).toBe(0);

    await click("Probelauf starten");
    await screen.findByText(/^Mit dem echten Aufruf von/);
    expect(result()).toHaveTextContent('telephone1"0301234"');
    await click("Erneut starten");
    await screen.findByRole("button", { name: "Mit früherem Lauf vergleichen" });
    const recorded = world.log[0]!.profile;
    expect(world.asked).toMatchObject([
        { call: recorded, inputs: [], keep: false },
        { call: recorded, inputs: [], keep: false },
    ]);

    await click("Eingaben ändern");
    expect(await screen.findByRole("button", { name: /The phone number is not complete\./, pressed: true })).toBeVisible();
}, 15_000);

test("a step for every table can take a real call", async () => {
    const { world, click } = await openWaiting((world) => (world.steps[0]!.sdkmessagefilterid = null));
    clickInApp(world, STEP);
    await screen.findByRole("button", { name: /Ohne Fehler fertig/, pressed: true }, SOON);
    await click("Probelauf starten");
    expect(await screen.findByText(/^Mit dem echten Aufruf von/)).toBeVisible();
}, 15_000);

test("says that the log of the environment before is still on when the window gets another connection", async () => {
    const { host, world } = await openWaiting();
    const before = world.environment;
    act(() => host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" }));
    expect(await screen.findByText(/Das Plug-in-Ablaufprotokoll von „Contoso“ bleibt an/)).toBeVisible();
    act(() => host.connect(before));
    await waitFor(() => expect(world.plugintracelogsetting).toBe(0));
    expect(screen.queryByText(/bleibt an/)).toBeNull();
}, 15_000);

test("says so too when the connection is no Dev environment any more", async () => {
    const { host, world } = await openWaiting();
    const before = world.environment;
    act(() => host.connect({ ...before, stage: "Production" }));
    expect(await screen.findByText(/Das Plug-in-Ablaufprotokoll von „Contoso“ bleibt an/)).toBeVisible();
    // It is still on there after a look at another environment.
    act(() => host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" }));
    expect(await screen.findByText("Adatum")).toBeVisible();
    expect(screen.getByText(/bleibt an/)).toBeVisible();
    act(() => host.connect(before));
    await waitFor(() => expect(world.plugintracelogsetting).toBe(0));
}, 15_000);

/** From now on Dataverse changes nothing, until the function is called. */
function refuseChanges({ actions }: Pick<Awaited<ReturnType<typeof openWaiting>>["host"], "actions">) {
    const { update } = actions;
    actions.update = () => Promise.reject(new Error("No answer."));
    return () => void (actions.update = update);
}

test("warns next to the run, too, and after another connection", async () => {
    const { world, host, click } = await openWaiting();
    refuseChanges(host);
    clickInApp(world, STEP);
    await screen.findByRole("button", { name: /Ohne Fehler fertig/, pressed: true }, SOON);
    await click("Probelauf starten");
    await screen.findByText(/^Mit dem echten Aufruf von/);
    expect(await screen.findByRole("alert")).toHaveTextContent("vielleicht noch eingeschaltet");
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
    act(() => host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" }));
    expect(await screen.findByText(/Das Plug-in-Ablaufprotokoll von „Contoso“ bleibt an/)).toBeVisible();
}, 15_000);

test("warns before a project is open when a closed window has left the settings on", async () => {
    const { host } = await openWaiting();
    refuseChanges(host);
    cleanup();
    render(<App host={host} locale="de" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("vielleicht noch eingeschaltet");
    expect(screen.getByRole("button", { name: "Ordner wählen" })).toBeVisible();
}, 15_000);

test("says when the settings of the environment are not back, and tries again", async () => {
    const { world, host, click } = await openWaiting();
    const acceptAgain = refuseChanges(host);
    await click("Nicht mehr warten");
    const note = await screen.findByRole("alert", undefined, SOON);
    expect(note).toHaveTextContent("Das Plug-in-Ablaufprotokoll der Umgebung ist vielleicht noch eingeschaltet.");
    acceptAgain();
    await click("Erneut versuchen");
    await screen.findByRole("button", { name: "Auf den nächsten Aufruf warten" });
    expect(within(document.body).queryByRole("alert")).toBeNull();
    expect(world.plugintracelogsetting).toBe(0);
}, 15_000);

test("offers no second try while a new wait is on its way, which the try would end", async () => {
    const { host, click } = await openWaiting();
    refuseChanges(host);
    await click("Nicht mehr warten");
    expect(await screen.findByRole("button", { name: "Erneut versuchen" }, SOON)).toBeVisible();
    host.actions.update = () => new Promise(() => {});
    await click("Auf den nächsten Aufruf warten");
    expect(await screen.findByRole("alert")).toHaveTextContent("vielleicht noch eingeschaltet");
    expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
}, 15_000);
