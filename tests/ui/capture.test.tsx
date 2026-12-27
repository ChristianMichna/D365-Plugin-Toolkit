import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { click as clickInApp, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { App } from "../../src/ui/App";
import { inputs, openProject, result, runs, value } from "../support/openWindow";

const STEP = "6f1c2a40-0000-4000-8000-0000000057e0";
/** The window looks every half second, and at the settings every five. */
const SOON = { timeout: 5000 };

async function openWaiting(change?: (world: FakeWorld) => void) {
    const opened = await openProject(change);
    await opened.choose(/^WatchAccount\s*Update/);
    await opened.click("Echter Klick in D365");
    expect(await screen.findByText("Wartet auf einen Klick in D365")).toBeVisible();
    // There is nothing to start yet.
    expect(screen.getByRole("button", { name: "Starten" })).toBeDisabled();
    return opened;
}

/** Until the function is called, everything the tool runs stays on its way. */
function holdRuns({ actions }: Pick<Awaited<ReturnType<typeof openWaiting>>["host"], "actions">) {
    const { execute } = actions;
    let goOn = () => {};
    const held = new Promise<void>((resolve) => (goOn = resolve));
    let started = 0;
    actions.execute = (...order) => {
        started++;
        return held.then(() => execute(...order));
    };
    return { isStarted: () => started > 0, goOn: () => act(() => Promise.resolve(goOn())) };
}

const calls = () => inputs().getAllByRole("button", { name: /ausgelöst/i });

test("runs the new code with every real call by itself, and the newest does not push away what the user looks at", async () => {
    const { world, run, click, user } = await openWaiting();
    clickInApp(world, STEP, "The phone number is not complete.");
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
    expect(value("telephone1")).toBe('"0301234"');
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toHaveTextContent("Ohne FehlerDirekt ausgelöst. In D365 fehlgeschlagen: The phone number is not complete.");
    expect(calls()[0]).toHaveAttribute("aria-pressed", "true");
    expect(world.asked).toMatchObject([{ call: world.log[0]!.profile, inputs: [], keep: false }]);

    // One click can set off several calls.
    const save = "6f1c2a40-0000-4000-8000-0000000005a7";
    clickInApp(world, STEP, null, { save, depth: 1 });
    clickInApp(world, STEP, null, { save, depth: 2 });
    await waitFor(() => expect(inputs().getByText(/^2 Aufrufe/)).toBeVisible(), SOON);
    await waitFor(
        () =>
            expect(
                calls()
                    .slice(0, 2)
                    .map((call) => call.textContent),
            ).toEqual(["Neu, Ohne FehlerDirekt ausgelöst", "Neu, Ohne FehlerAusgelöst durch ein Plugin, Tiefe 2"]),
        SOON,
    );
    expect(calls()[2]).toHaveAttribute("aria-pressed", "true");
    expect(world.plugintracelogsetting).toBe(2);

    await user.click(calls()[1]!);
    expect(calls()[1]).toHaveAttribute("aria-pressed", "true");
    expect(calls()[1]).not.toHaveTextContent("Neu");
    await run();
    expect(world.asked).toHaveLength(4);
    expect(world.asked[3]).toEqual(world.asked[2]);

    // The settings come back as soon as nobody waits any more.
    await click("Selbst eingeben");
    await waitFor(() => expect(world.plugintracelogsetting).toBe(0), SOON);
}, 20_000);

test("runs a call once more when another plug-in has changed its values, and says so", async () => {
    const { world, run, click, user } = await openWaiting((world) => (world.logsAfterMs = 2000));
    clickInApp(world, STEP, null, { changedTo: "030 99" });
    await waitFor(() => expect(value("telephone1")).toBe('"0301234"'), SOON);
    expect(await result().findByText(/Ein anderes Plugin hat die Werte/, undefined, SOON)).toBeVisible();
    // What the user looks at stays until they want to see the other one.
    expect(value("telephone1")).toBe('"0301234"');
    expect(calls()).toHaveLength(1);
    await user.click(await result().findByRole("button", { name: "Lauf mit den geänderten Werten zeigen" }, SOON));
    expect(value("telephone1")).toBe('"03099"');
    expect(result().queryByText(/Ein anderes Plugin hat die Werte/)).toBeNull();
    // From now on the call has the right values, whichever run is in view.
    await click("Frühere Läufe");
    await user.click(runs()[1]!);
    expect(value("telephone1")).toBe('"0301234"');
    await run();
    expect(value("telephone1")).toBe('"03099"');
}, 20_000);

test("a call whose second run has failed starts again with the changed values", async () => {
    const { world, host, run, user } = await openWaiting((world) => (world.logsAfterMs = 2500));
    clickInApp(world, STEP, null, { changedTo: "030 99" });
    await waitFor(() => expect(value("telephone1")).toBe('"0301234"'), SOON);
    const { execute } = host.actions;
    host.actions.execute = () => Promise.reject(new Error("The sandbox is busy."));
    expect(await inputs().findByText(/The sandbox is busy/, undefined, SOON)).toBeVisible();
    host.actions.execute = execute;
    expect(result().getByText(/Ein anderes Plugin hat die Werte/)).toBeVisible();
    await user.click(calls()[0]!);
    await run();
    expect(value("telephone1")).toBe('"03099"');
    expect(result().queryByText(/Ein anderes Plugin hat die Werte/)).toBeNull();
}, 20_000);

test("who waits again gets the values the log has brought meanwhile", async () => {
    const { world, run, click, user } = await openWaiting((world) => {
        // Somebody else has the log on, so it goes on after the wait.
        world.plugintracelogsetting = 2;
        world.steps[0]!.enablepluginprofiler = true;
        world.logsAfterMs = 2500;
    });
    clickInApp(world, STEP, null, { changedTo: "030 99" });
    await waitFor(() => expect(value("telephone1")).toBe('"0301234"'), SOON);
    await click("Selbst eingeben");
    await waitFor(() => expect(world.log).toHaveLength(1), SOON);
    await click("Echter Klick in D365");
    await waitFor(() => expect(calls()).toHaveLength(1), SOON);
    await user.click(calls()[0]!);
    expect(result().getByText(/Ein anderes Plugin hat die Werte/)).toBeVisible();
    await run();
    expect(value("telephone1")).toBe('"03099"');
}, 20_000);

test("what the user looks at stays in view while a real call is on its way", async () => {
    const { world, host, click, choose } = await openWaiting();
    const { isStarted, goOn } = holdRuns(host);
    clickInApp(world, STEP);
    await waitFor(() => expect(isStarted()).toBe(true), SOON);
    // Nobody has started that one.
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
    await click("Selbst eingeben");
    await goOn();
    expect(await screen.findByRole("button", { name: "Frühere Läufe" })).toBeVisible();
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
    await choose(/^CleanPhone/);
    expect(screen.getByRole("heading", { name: "CleanPhone" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Frühere Läufe" })).toBeNull();
}, 15_000);

test("says why a real call could not run, and lets the user start it again", async () => {
    const { world, host, run, user } = await openWaiting();
    const { execute } = host.actions;
    host.actions.execute = () => Promise.reject(new Error("The sandbox is busy."));
    clickInApp(world, STEP);
    expect(await inputs().findByText(/The sandbox is busy/, undefined, SOON)).toBeVisible();
    host.actions.execute = execute;
    await user.click(calls()[0]!);
    await run();
    expect(world.asked).toMatchObject([{ call: world.log[0]!.profile }]);
    expect(inputs().queryByText(/The sandbox is busy/)).toBeNull();
}, 15_000);

test("who has stopped waiting changes the settings again only with another click", async () => {
    const { world, click } = await openWaiting();
    await click("Nicht mehr warten");
    await screen.findByRole("button", { name: "Wieder warten" }, SOON);
    expect(world.plugintracelogsetting).toBe(0);
    await click(/^Contoso\.Sales\.dll/);
    await click("Weiter");
    expect(await screen.findByText("Wartet gerade nicht")).toBeVisible();
    // Time enough for a wait to begin.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(world.plugintracelogsetting).toBe(0);
    await click("Wieder warten");
    await waitFor(() => expect(world.plugintracelogsetting).toBe(2));
}, 15_000);

test("the call the user has chosen stays, whatever comes in or was started elsewhere", async () => {
    const { world, choose, click, run, pickRecord } = await openWaiting();
    clickInApp(world, STEP);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
    clickInApp(world, STEP);
    await waitFor(() => expect(calls()).toHaveLength(2), SOON);
    const time = result().getByText(/Mit dem echten Aufruf von/).textContent;
    // Another class runs meanwhile, and the user comes back.
    await choose(/^PlanVisit/);
    await pickRecord("Account", "Contoso ?6f");
    await run();
    await choose(/^WatchAccount\s*Update/);
    expect(result().getByText(/Mit dem echten Aufruf von/)).toHaveTextContent(time);
    expect(result().queryByText(/noch der Lauf davor/)).toBeNull();
    expect(await screen.findByText("Wartet gerade nicht", undefined, SOON)).toBeVisible();
    await click("Wieder warten");
    await screen.findByText("Wartet auf einen Klick in D365");
    clickInApp(world, STEP);
    await waitFor(() => expect(calls()).toHaveLength(3), SOON);
    await waitFor(() => expect(calls()[0]).toHaveTextContent("Neu"), SOON);
    expect(result().getByText(/Mit dem echten Aufruf von/)).toHaveTextContent(time);
}, 25_000);

test("a class that has no step any more can still be started", async () => {
    const { choose, click, user } = await openProject();
    await choose(/^CleanPhone/);
    await click("Echter Klick in D365");
    await user.selectOptions(screen.getByRole("combobox", { name: "Bei" }), "Custom API oder andere Nachricht");
    expect(inputs().getByRole("button", { name: "Eingabe hinzufügen" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Starten" })).toBeEnabled();
});

test("a look at the run of an earlier real call changes nothing in the environment", async () => {
    const { world, click, user } = await openWaiting();
    clickInApp(world, STEP);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
    await click("Selbst eingeben");
    await waitFor(() => expect(world.plugintracelogsetting).toBe(0), SOON);
    await click("Frühere Läufe");
    await user.click(runs()[0]!);
    expect(await inputs().findByText("Wartet gerade nicht")).toBeVisible();
    expect(calls()).toHaveLength(1);
    expect(world.plugintracelogsetting).toBe(0);
    await click("Wieder warten");
    await waitFor(() => expect(world.plugintracelogsetting).toBe(2));
}, 15_000);

test("a step for every table can take a real call", async () => {
    const { world } = await openWaiting((world) => (world.steps[0]!.sdkmessagefilterid = null));
    clickInApp(world, STEP);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
}, 15_000);

test("a class without a step cannot wait for a real call, and says why", async () => {
    const { choose, click, world } = await openProject();
    await choose(/^CleanPhone/);
    await click("Echter Klick in D365");
    expect(screen.getByText(/schneidet nur Aufrufe eines Steps mit/)).toBeVisible();
    expect(world.plugintracelogsetting).toBe(0);
});

test("a call can stop at a breakpoint", async () => {
    const { world, click, run } = await openWaiting();
    clickInApp(world, STEP);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
    // The first one is chosen by itself, so that it can start again at once.
    await run();
    expect(world.asked).toHaveLength(2);
    expect(world.asked[1]).toEqual(world.asked[0]);
    await click("Haltepunkt in Zeile 21");
    await click("Starten, hält an 1 Haltepunkt");
    expect(await screen.findByRole("heading", { name: "Angehalten in Zeile 21 von WatchAccount.cs" })).toBeVisible();
    await click(/^Weiter/);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von.*Auf deinem Rechner/)).toBeVisible());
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
    clickInApp(world, STEP);
    await waitFor(() => expect(result().getByText(/Mit dem echten Aufruf von/)).toBeVisible(), SOON);
    refuseChanges(host);
    await click("Selbst eingeben");
    expect(await screen.findByText(/vielleicht noch eingeschaltet/, undefined, SOON)).toBeVisible();
    expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
    act(() => host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" }));
    expect(await screen.findByText(/Das Plug-in-Ablaufprotokoll von „Contoso“ bleibt an/)).toBeVisible();
}, 15_000);

test("warns before a project is open when a closed window has left the settings on", async () => {
    const { host } = await openWaiting();
    refuseChanges(host);
    cleanup();
    render(<App host={host} locale="de" />);
    expect(await screen.findByText(/vielleicht noch eingeschaltet/, undefined, SOON)).toBeVisible();
    expect(screen.getByRole("button", { name: "Ordner wählen" })).toBeVisible();
}, 15_000);

test("says when the settings of the environment are not back, and tries again", async () => {
    const { world, host, click } = await openWaiting();
    const acceptAgain = refuseChanges(host);
    await click("Nicht mehr warten");
    const note = await screen.findByRole("alert", undefined, SOON);
    expect(note).toHaveTextContent(
        "Das Plug-in-Ablaufprotokoll der Umgebung ist vielleicht noch eingeschaltet, oder der Step des Tools und seine Notizen sind noch da.",
    );
    acceptAgain();
    await click("Erneut versuchen");
    await screen.findByRole("button", { name: "Wieder warten" });
    expect(within(document.body).queryByRole("alert")).toBeNull();
    expect(world.plugintracelogsetting).toBe(0);
}, 15_000);

test("offers no second try while a new wait is on its way, which the try would end", async () => {
    const { host, click } = await openWaiting();
    refuseChanges(host);
    await click("Nicht mehr warten");
    expect(await screen.findByRole("button", { name: "Erneut versuchen" }, SOON)).toBeVisible();
    host.actions.update = () => new Promise(() => {});
    await click("Wieder warten");
    expect(await screen.findByText(/vielleicht noch eingeschaltet/, undefined, SOON)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
}, 15_000);
