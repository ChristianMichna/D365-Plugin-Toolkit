import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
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

test("says what is missing on the computer", async () => {
    const { click, host, world, user } = await openWithRecord();
    const failWith = (code: string) => {
        const fail = () => Promise.reject(Object.assign(new Error(`Worker API: ${code}`), { code }));
        host.startLocal = createPptbLocalStart({ connect: fail });
    };
    const working = host.startLocal;
    failWith("RUNTIME_NOT_FOUND");
    await click(START);
    expect(await screen.findByText(/\.NET-Laufzeit/)).toBeVisible();
    failWith("APPROVAL_DENIED");
    await click(START);
    expect(await screen.findByText(/nicht erlaubt/)).toBeVisible();
    host.startLocal = working;
    world.files.delete(`${BIN}\\Microsoft.Xrm.Sdk.dll`);
    await user.click(screen.getByRole("button", { name: START }));
    expect(await screen.findByText(/Microsoft\.Xrm\.Sdk\.dll/)).toBeVisible();
    expect(values).toThrow();
});
