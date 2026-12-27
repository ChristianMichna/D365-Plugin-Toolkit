import { screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { FakeWorld } from "../../src/adapters/fake/demoWorld";
import { unpack } from "../../src/core/wire";
import { createPptbLocalStart } from "../../src/adapters/pptb/pptbHost";
import { currentLine, openProject, result, value, values } from "../support/openWindow";

const START = "Mit Haltepunkten starten";
const BIN = "C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462";

const stopped = (line: number, file = "ApproveOpportunity.cs") => screen.findByRole("heading", { name: `Angehalten in Zeile ${line} von ${file}` });
const openCalls = () => within(screen.getByRole("group", { name: "Offene Aufrufe" })).getAllByRole("button");
const breakpoint = (line: number) => screen.getByRole("button", { name: `Haltepunkt in Zeile ${line}` });

async function openWithRecord(record = "Framework 2027") {
    const opened = await openProject();
    await opened.pickRecord("Target", record);
    return opened;
}

test("stops in the first line and goes on line by line, into a method and out of it", async () => {
    const { click, user } = await openWithRecord();
    await click(START);
    expect(await stopped(9)).toBeVisible();
    await click(/^Nächste Zeile/);
    await stopped(10);
    for (const line of [11, 14, 15]) {
        await user.keyboard("{F10}");
        await stopped(line);
    }
    expect(currentLine()).toContain("ReadLimit(service)");
    expect(value("value")).toBe("null");
    // What comes later is not there yet.
    expect(screen.queryByText("limit = 50000")).toBeNull();
    await user.keyboard("{F11}");
    await stopped(32);
    expect(openCalls().map((call) => call.textContent)).toEqual(["ApproveOpportunity.ReadLimit 32", "ApproveOpportunity.Run 15", "PluginBase.Execute 16"]);
    await user.keyboard("{Shift>}{F11}{/Shift}");
    await stopped(16);
    expect(value("limit")).toBe("50000");
    // The line that crashes leaves the method, and the next stop says why.
    await user.keyboard("{F10}");
    await stopped(18, "PluginBase.cs");
    expect(within(result()).getByText(/^Zeile 16 von ApproveOpportunity.cs hat eine NullReferenceException geworfen/)).toBeVisible();
    await user.keyboard("{F10}");
    await stopped(19, "PluginBase.cs");
    expect(within(result()).queryByText(/geworfen/)).toBeNull();
    await click(/^Weiter/);
    expect(await screen.findByRole("heading", { name: "Absturz in Zeile 16 von ApproveOpportunity.cs" })).toBeVisible();
    expect(within(result()).getByText(/Auf deinem Rechner/)).toBeVisible();
    expect(within(screen.getByRole("group", { name: "Läufe" })).getAllByRole("button")).toHaveLength(1);
});

test("shows what was before, and the values of the method that has called", async () => {
    const { click, user } = await openWithRecord();
    await click(START);
    await stopped(9);
    for (const key of ["{F10}", "{F10}", "{F10}", "{F10}", "{F11}"]) await user.keyboard(key);
    await stopped(32);
    await click("ApproveOpportunity.Run 15");
    expect(currentLine()).toContain("ReadLimit(service)");
    expect(value("target")).toContain("opportunity 6f1c2a40");
    await click("Ein Schritt zurück");
    expect(currentLine()).toContain("GetAttributeValue");
    // The run itself has not moved.
    expect(await stopped(32)).toBeVisible();
});

test("stops at a breakpoint, also at the next start", async () => {
    const { click, user } = await openWithRecord("Service contract");
    await click(START);
    await stopped(9);
    await user.click(breakpoint(20));
    expect(breakpoint(20)).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{F5}");
    await stopped(20);
    expect(value("step")).toBe("1");
    await user.keyboard("{F5}");
    await expect.poll(() => value("step")).toBe("2");
    await user.keyboard("{F5}");
    expect(await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" })).toBeVisible();
    await click("Eingaben ändern");
    expect(screen.getByText(/ApproveOpportunity\.cs, Zeile 20/)).toBeVisible();
    await click(START);
    await stopped(20);
    await user.click(breakpoint(20));
    await user.keyboard("{F5}");
    expect(await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" })).toBeVisible();
});

test("a finished run is a place to set breakpoints and start again", async () => {
    const { click, start, user } = await openProject();
    await start("Framework 2027");
    await user.click(breakpoint(14));
    await click(START);
    await stopped(14);
    await click(/^Beenden/);
    // Back at the run from before, and nothing was added.
    expect(await screen.findByRole("heading", { name: /^Absturz in Zeile 16/ })).toBeVisible();
    expect(within(screen.getByRole("group", { name: "Läufe" })).getAllByRole("button")).toHaveLength(1);
});

test("the user can look at something else while the code waits", async () => {
    const { click, host } = await openWithRecord();
    await click(START);
    await stopped(9);
    await click(/^PlanVisit/);
    expect(screen.getByRole("heading", { name: "PlanVisit starten" })).toBeVisible();
    expect(screen.getByRole("button", { name: START })).toBeDisabled();
    await click(/Angehalten in Zeile 9/);
    expect(await stopped(9)).toBeVisible();
    expect(host.localPrograms()).toBe(1);
    await click(/^Beenden/);
    await expect.poll(() => host.localPrograms()).toBe(0);
});

test("another connection ends the run, and the code asks nothing of the new environment", async () => {
    const { click, host, world } = await openWithRecord();
    await click(START);
    await stopped(9);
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
    const { click, host, world } = await openWithRecord();
    const asked = vi.spyOn(host.actions, "execute");
    const agree = holdConsent(world);
    await click(START);
    await screen.findByRole("heading", { name: /^Startet/ });
    await click(/^Beenden/);
    const agreeToNext = holdConsent(world);
    await click(START);
    agree();
    await screen.findByRole("heading", { name: /^Startet/ });
    await expect.poll(() => host.localPrograms()).toBe(1);
    expect(screen.queryByText(/ALREADY_STARTED/)).toBeNull();
    await expect
        .poll(() => {
            agreeToNext();
            return screen.queryByRole("heading", { name: "Angehalten in Zeile 9 von ApproveOpportunity.cs" });
        })
        .not.toBeNull();
    expect(host.localPrograms()).toBe(1);
    const begun = asked.mock.calls.filter(([, { Request }]) => (unpack(Request as string) as { do: string }).do === "context");
    expect(begun).toHaveLength(1);
});

test("a breakpoint that is set while PPTB still asks counts", async () => {
    const { click, start, user, world } = await openProject();
    await start("Service contract");
    await user.click(breakpoint(14));
    const agree = holdConsent(world);
    await click(START);
    await screen.findByRole("heading", { name: /^Startet/ });
    // The run from before.
    await user.click(
        within(screen.getByRole("group", { name: "Läufe" }))
            .getAllByRole("button")
            .at(-1)!,
    );
    await user.click(breakpoint(20));
    agree();
    await click(/Angehalten in Zeile 14/);
    await stopped(14);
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
    const { click, world } = await openWithRecord();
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
    expect(values).toThrow();
});

test("a run that did not start is forgotten with the next one", async () => {
    const { click, world } = await openWithRecord("Service contract");
    refuse(world, "DOWNLOAD_FAILED");
    await click(START);
    expect(await screen.findByText(/nuget\.org laden/)).toBeVisible();
    await click(/^PlanVisit/);
    expect(screen.queryByText(/nuget\.org laden/)).toBeNull();
    await click(/^ApproveOpportunity/);
    await click(START);
    expect(await screen.findByText(/nuget\.org laden/)).toBeVisible();
    await click("Probelauf starten");
    expect(await screen.findByRole("heading", { name: "Ohne Fehler durchgelaufen" })).toBeVisible();
    expect(screen.queryByText(/nuget\.org laden/)).toBeNull();
});

test("says so when the code takes the program down", async () => {
    const { click, host } = await openWithRecord();
    await click(START);
    await stopped(9);
    host.crashLocal();
    expect(await screen.findByText(/mitten im Lauf beendet/)).toBeVisible();
});

test("a program that PPTB could not end is ended before the next run", async () => {
    const { click, host, world } = await openWithRecord();
    await click(START);
    await stopped(9);
    const works = world.beforeStop;
    world.beforeStop = () => Promise.reject(new Error("Worker API: STOP_FAILED"));
    await click(/^Beenden/);
    expect(await screen.findByText(/nicht beenden/)).toBeVisible();
    world.beforeStop = works;
    await click(START);
    expect(await stopped(9)).toBeVisible();
    expect(screen.queryByText(/nicht beenden/)).toBeNull();
    expect(host.localPrograms()).toBe(1);
});

test("a connection that is lost in the middle leaves what was recorded until then", async () => {
    const { click, host } = await openWithRecord();
    await click(START);
    await stopped(9);
    vi.spyOn(host.actions, "execute").mockRejectedValue(new Error("The connection is gone"));
    await click(/^Weiter/);
    expect(await within(result()).findByText(/The connection is gone/)).toBeVisible();
    expect(currentLine()).not.toBe("");
    expect(within(screen.getByRole("group", { name: "Läufe" })).getAllByRole("button")).toHaveLength(1);
});

test.each([
    ["RUNTIME_NOT_FOUND", /passende \.NET-Laufzeit/],
    ["ARCHITECTURE_MISMATCH", /passende \.NET-Laufzeit/],
    ["ARCHITECTURE_UNSUPPORTED", /passende \.NET-Laufzeit/],
    ["ALREADY_STARTED", /nicht beenden/],
])("says in words of the user that PPTB answers %s", async (code, words) => {
    const { click, world } = await openWithRecord();
    refuse(world, code);
    await click(START);
    expect(await screen.findByText(words)).toBeVisible();
});

test("an answer without the data the tool needs is named, not the words of the program", async () => {
    const { click, host } = await openWithRecord();
    await click(START);
    await stopped(9);
    await click(/^Beenden/);
    vi.spyOn(host.actions, "execute").mockResolvedValue({});
    await click(START);
    expect(await screen.findByText(/fehlen Daten/)).toBeVisible();
});
