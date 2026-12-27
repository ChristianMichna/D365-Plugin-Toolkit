import { screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { unpack } from "../../src/core/wire";
import { createPptbLocalStart } from "../../src/adapters/pptb/pptbHost";
import { bar, currentLine, details, openProject, result, runs, value } from "../support/openWindow";

const START = /^Starten, hält an/;
const BIN = "C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462";

const stopped = (line: number, file = "ApproveOpportunity.cs") => screen.findByRole("heading", { name: `Angehalten in Zeile ${line} von ${file}` });
const openCalls = () => within(screen.getByRole("group", { name: "Offene Aufrufe" })).getAllByRole("button");
const breakpoint = (line: number) => screen.getByRole("button", { name: `Haltepunkt in Zeile ${line}` });

/** With a breakpoint in the first line, which is known before anything has run. */
async function openWithBreakpoint(record = "Framework 2027") {
    const opened = await openProject();
    await opened.pickRecord("Target", record);
    await opened.click("Haltepunkt in Zeile 10");
    return opened;
}

test("stops at a breakpoint and goes on line by line, into a method and out of it", async () => {
    const { click, user } = await openWithBreakpoint();
    await click(START);
    expect(await stopped(10)).toBeVisible();
    expect(currentLine()).toContain("wartet hier");
    await click(/^Nächste Zeile/);
    await stopped(11);
    for (const line of [14, 15]) {
        await user.keyboard("{F10}");
        await stopped(line);
    }
    expect(currentLine()).toContain("ReadLimit(service)");
    expect(value("value")).toBe("null");
    // What comes later is not there yet.
    expect(details().queryByText("limit")).toBeNull();
    await user.keyboard("{F11}");
    await stopped(32);
    expect(openCalls().map((call) => call.textContent)).toEqual(["PluginBase.Execute 16", "ApproveOpportunity.Run 15", "ApproveOpportunity.ReadLimit 32"]);
    await user.keyboard("{Shift>}{F11}{/Shift}");
    await stopped(16);
    expect(value("limit")).toBe("50000");
    // The line that crashes leaves the method, and the next stop says why.
    await user.keyboard("{F10}");
    await stopped(18, "PluginBase.cs");
    expect(result().getByText(/^Zeile 16 von ApproveOpportunity.cs hat eine NullReferenceException geworfen/)).toBeVisible();
    await user.keyboard("{F10}");
    await stopped(19, "PluginBase.cs");
    expect(result().queryByText(/geworfen/)).toBeNull();
    await click(/^Weiter/);
    expect(await screen.findByRole("heading", { name: "Absturz in Zeile 16 von ApproveOpportunity.cs" })).toBeVisible();
    expect(result().getByText(/Auf deinem Rechner/)).toBeVisible();
    await click("Frühere Läufe");
    expect(runs()).toHaveLength(1);
});

test("shows what was before, and the values of the method that has called", async () => {
    const { click, user } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    for (const key of ["{F10}", "{F10}", "{F10}", "{F11}"]) await user.keyboard(key);
    await stopped(32);
    await click("ApproveOpportunity.Run 15");
    expect(currentLine()).toContain("ReadLimit(service)");
    expect(value("target")).toContain("opportunity 6f1c2a40");
    await click("Zurück");
    expect(currentLine()).toContain("GetAttributeValue");
    // The run itself has not moved.
    expect(await stopped(32)).toBeVisible();
});

test("stops at a breakpoint each time, also at the next start", async () => {
    const { click, user } = await openWithBreakpoint("Service contract");
    await click(START);
    await stopped(10);
    await user.click(breakpoint(10));
    await user.click(breakpoint(20));
    expect(breakpoint(20)).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{F5}");
    await stopped(20);
    expect(value("step")).toBe("1");
    await user.keyboard("{F5}");
    await expect.poll(() => value("step")).toBe("2");
    await user.keyboard("{F5}");
    expect(await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" })).toBeVisible();
    await click("Starten, hält an 1 Haltepunkt");
    await stopped(20);
    await user.click(breakpoint(20));
    await user.keyboard("{F5}");
    expect(await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" })).toBeVisible();
    // Without a breakpoint the next run is one in the environment.
    expect(screen.getByRole("button", { name: "Starten" })).toBeEnabled();
});

test("stops although the build spells the path in another way than the disk", async () => {
    const opened = await openProject((world) => {
        for (const run of world.runs) run.recording = run.recording.replaceAll("C:\\\\Source", "c:\\\\source");
        for (const [path, file] of [...world.files]) world.files.set(path.replace("C:\\Source", "c:\\source"), file);
    });
    const { click, pickRecord, user } = opened;
    await pickRecord("Target", "Framework 2027");
    await click("Haltepunkt in Zeile 14");
    await click(START);
    // Only a recording says how. The code does not run a second time without the user.
    expect(await screen.findByText(/lief an deinen Haltepunkten vorbei/)).toBeVisible();
    expect(opened.world.asked).toHaveLength(1);
    await click(START);
    await stopped(14);
    expect(breakpoint(14)).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{F5}");
    await screen.findByRole("heading", { name: /^Absturz in Zeile 16/ });
    await user.click(breakpoint(14));
    expect(screen.getByRole("button", { name: "Starten" })).toBeEnabled();
});

test("a run that is ended leaves the one from before in view", async () => {
    const { click, start, user } = await openProject();
    await start("Framework 2027");
    await user.click(breakpoint(14));
    await click(START);
    await stopped(14);
    await click(/^Beenden/);
    expect(await screen.findByRole("heading", { name: /^Absturz in Zeile 16/ })).toBeVisible();
    expect(result().getByText(/Du hast den letzten Lauf beendet/)).toBeVisible();
    await click("Frühere Läufe");
    expect(runs()).toHaveLength(1);
});

test("a run that keeps its data never stops, because the one on the computer keeps nothing", async () => {
    const { user } = await openWithBreakpoint();
    expect(screen.getByRole("button", { name: START })).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: "Daten behalten" }));
    expect(screen.queryByRole("button", { name: START })).toBeNull();
    expect(screen.getByRole("button", { name: "Ausführen und Daten behalten" })).toBeDisabled();
});

test("the user can look at something else while the code waits", async () => {
    const { choose, click, host, user } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    await choose(/^PlanVisit/);
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
    // The breakpoint of the other class does not count here, and with one of its own it has to wait.
    expect(bar().getByRole("button", { name: "Starten" })).toBeEnabled();
    await user.click((await screen.findAllByRole("button", { name: /^Haltepunkt in Zeile/ }))[0]!);
    expect(bar().getByRole("button", { name: START })).toBeDisabled();
    await click("ApproveOpportunity hält in Zeile 10");
    expect(await stopped(10)).toBeVisible();
    expect(host.localPrograms()).toBe(1);
    await click(/^Beenden/);
    await expect.poll(() => host.localPrograms()).toBe(0);
});

test("who has confirmed to keep data has to do it again after a look at another class", async () => {
    const { choose, click, user } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    await choose(/^PlanVisit/);
    await user.click(screen.getByRole("checkbox", { name: "Daten behalten" }));
    await user.click(screen.getByRole("checkbox", { name: /„Contoso“ dauerhaft ändern/ }));
    const keep = () => bar().getByRole("button", { name: "Ausführen und Daten behalten" });
    expect(keep()).toBeEnabled();
    await click("ApproveOpportunity hält in Zeile 10");
    await stopped(10);
    await choose(/^PlanVisit/);
    expect(keep()).toBeDisabled();
});

test("what is entered while the code waits is for the next run, and the way back brings the inputs of this one", async () => {
    const { choose, click, pickRecord } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    // Its result would come up behind the code that waits.
    await click("Haltepunkt in Zeile 10");
    expect(bar().getByRole("button", { name: "Starten" })).toBeDisabled();
    await pickRecord("Target", "Service contract");
    expect(result().getByText(/hat noch die von davor/)).toBeVisible();
    await choose(/^PlanVisit/);
    await click("ApproveOpportunity hält in Zeile 10");
    expect(await screen.findByRole("button", { name: "Target: Framework 2027" })).toBeVisible();
    expect(result().queryByText(/hat noch die von davor/)).toBeNull();
});

test("an earlier run the user opens is not taken for the one before that was ended", async () => {
    const { click, start, user } = await openProject();
    await start("Framework 2027");
    await start("Service contract");
    await user.click(breakpoint(14));
    await click(START);
    await stopped(14);
    await click(/^Beenden/);
    expect(await screen.findByText(/Du hast den letzten Lauf beendet/)).toBeVisible();
    await click("Frühere Läufe");
    await user.click(runs()[1]!);
    expect(screen.queryByText(/Du hast den letzten Lauf beendet/)).toBeNull();
});

test("another connection ends the run, and the code asks nothing of the new environment", async () => {
    const { click, host, world } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    host.connect({ ...world.environment, id: "other", name: "Other" });
    await expect.poll(() => host.localPrograms()).toBe(0);
    expect(screen.queryByText(/Angehalten/)).toBeNull();
});

/** PPTB asks the user, until the function it returns is called. */
function holdConsent(world: FakeWorld) {
    let agree = () => {};
    world.consent = () => new Promise((resolve) => (agree = resolve));
    return () => agree();
}

test("a run that is ended while PPTB still asks never begins, and the next one can start", async () => {
    const { click, host, world } = await openWithBreakpoint();
    const asked = vi.spyOn(host.actions, "execute");
    const agree = holdConsent(world);
    await click(START);
    await screen.findByRole("heading", { name: /^Startet/ });
    await click(/^Beenden/);
    expect(await screen.findByRole("heading", { name: "Beendet, bevor der Code fertig war" })).toBeVisible();
    const agreeToNext = holdConsent(world);
    await click(START);
    agree();
    await screen.findByRole("heading", { name: /^Startet/ });
    await expect.poll(() => host.localPrograms()).toBe(1);
    expect(screen.queryByText(/ALREADY_STARTED/)).toBeNull();
    await expect
        .poll(() => {
            agreeToNext();
            return screen.queryByRole("heading", { name: "Angehalten in Zeile 10 von ApproveOpportunity.cs" });
        })
        .not.toBeNull();
    expect(host.localPrograms()).toBe(1);
    const begun = asked.mock.calls.filter(([, { Request }]) => (unpack(Request as string) as { do: string }).do === "context");
    expect(begun).toHaveLength(1);
});

test("a breakpoint that is set while PPTB still asks counts", async () => {
    const { click, user, world } = await openWithBreakpoint("Service contract");
    const agree = holdConsent(world);
    await click(START);
    await screen.findByRole("heading", { name: /^Startet/ });
    await user.click(breakpoint(20));
    agree();
    await stopped(10);
    await user.keyboard("{F5}");
    expect(await stopped(20)).toBeVisible();
});

/** PPTB does not start the program, and says why the way its windows get to hear of it. */
function refuse(world: FakeWorld, code: string) {
    const ready = () => Promise.reject(new Error(`Worker API: ${code}`));
    const connect = () => Promise.resolve({ ready: ready() } as unknown as ToolBoxAPI.WorkerSession);
    world.consent = () => createPptbLocalStart({ connect })({ environment: () => Promise.reject(new Error()), stopped() {}, exited() {} }).ready;
}

test("says what is missing on the computer", async () => {
    const { click, world } = await openWithBreakpoint();
    const isAllowed = world.consent;
    refuse(world, "RUNTIME_NOT_FOUND");
    await click(START);
    expect(await screen.findByText(/\.NET-Laufzeit/)).toBeVisible();
    refuse(world, "APPROVAL_DENIED");
    await click(START);
    expect(await screen.findByText(/nicht erlaubt wurde/)).toBeVisible();
    world.consent = isAllowed;
    world.files.delete(`${BIN}\\Microsoft.Xrm.Sdk.dll`);
    await click(START);
    expect(await screen.findByText(/Microsoft\.Xrm\.Sdk\.dll/)).toBeVisible();
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
});

test("a run that did not start is forgotten with the next one", async () => {
    const { choose, click, run, user, world } = await openWithBreakpoint("Service contract");
    refuse(world, "DOWNLOAD_FAILED");
    await click(START);
    expect(await screen.findByText(/nuget\.org laden/)).toBeVisible();
    await choose(/^PlanVisit/);
    expect(screen.queryByText(/nuget\.org laden/)).toBeNull();
    await choose(/^ApproveOpportunity/);
    await click(START);
    expect(await screen.findByText(/nuget\.org laden/)).toBeVisible();
    await user.click(breakpoint(10));
    await run();
    expect(screen.queryByText(/nuget\.org laden/)).toBeNull();
});

test("says so when the code takes the program down", async () => {
    const { click, host } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    host.crashLocal();
    expect(await screen.findByText(/mitten im Lauf beendet/)).toBeVisible();
});

test("a program that PPTB could not end is ended before the next run", async () => {
    const { click, host, world } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    const works = world.beforeStop;
    world.beforeStop = () => Promise.reject(new Error("Worker API: STOP_FAILED"));
    await click(/^Beenden/);
    expect(await screen.findByText(/nicht beenden/)).toBeVisible();
    world.beforeStop = works;
    await click(START);
    expect(await stopped(10)).toBeVisible();
    expect(screen.queryByText(/nicht beenden/)).toBeNull();
    expect(host.localPrograms()).toBe(1);
});

test("a connection that is lost in the middle leaves what was recorded until then", async () => {
    const { click, host } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    vi.spyOn(host.actions, "execute").mockRejectedValue(new Error("The connection is gone"));
    await click(/^Weiter/);
    expect(await screen.findByText(/The connection is gone/)).toBeVisible();
    expect(currentLine()).not.toBe("");
    await click("Frühere Läufe");
    expect(runs()).toHaveLength(1);
});

test.each([
    ["RUNTIME_NOT_FOUND", /passende \.NET-Laufzeit/],
    ["ARCHITECTURE_MISMATCH", /passende \.NET-Laufzeit/],
    ["ARCHITECTURE_UNSUPPORTED", /passende \.NET-Laufzeit/],
    ["ALREADY_STARTED", /nicht beenden/],
])("says in words of the user that PPTB answers %s", async (code, words) => {
    const { click, world } = await openWithBreakpoint();
    refuse(world, code);
    await click(START);
    expect(await screen.findByText(words)).toBeVisible();
});

test("an answer without the data the tool needs is named, not the words of the program", async () => {
    const { click, host } = await openWithBreakpoint();
    await click(START);
    await stopped(10);
    await click(/^Beenden/);
    vi.spyOn(host.actions, "execute").mockResolvedValue({});
    await click(START);
    expect(await screen.findByText(/fehlen Daten/)).toBeVisible();
});
