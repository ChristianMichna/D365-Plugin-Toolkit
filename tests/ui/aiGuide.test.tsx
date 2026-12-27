/** The overview of what an AI can do has to say what the tool really offers it. */
import { readFileSync } from "node:fs";
import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { CATALOGS } from "../../src/ui/i18n";
import { openWindow } from "../support/openWindow";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as unknown;
const manifest = read("pptb.config.json") as { invocation: { prefill: { properties: { action: { enum: string[] } } } } };
const { displayName } = read("package.json") as { displayName: string };

async function openGuide({ isRefused = false } = {}) {
    const { user, host } = openWindow();
    const copied: string[] = [];
    host.copyText = (text) => (isRefused ? Promise.reject(new Error("no")) : Promise.resolve(void copied.push(text)));
    await screen.findByText("Contoso");
    await user.click(screen.getByRole("button", { name: "Mit KI nutzen" }));
    return { user, copied, guide: within(screen.getByRole("dialog", { name: /^Was eine KI/ })) };
}

it("explains every action an AI can call", async () => {
    const { guide } = await openGuide();
    const actions = CATALOGS.de.messages.aiGuide.actions;
    expect(Object.keys(actions).sort()).toEqual([...manifest.invocation.prefill.properties.action.enum].sort());
    const titles = Object.values(actions).map(({ title }) => title);
    expect(guide.getAllByRole("heading", { level: 3 }).map((heading) => heading.firstChild?.textContent)).toEqual(titles);
});

it("names the connection of the window, and the tool the way PPTB does in front of an AI", async () => {
    const { guide } = await openGuide();
    expect(guide.getByText(/wähle „Contoso“/)).toBeVisible();
    expect(guide.getByText(displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-"))).toBeVisible();
});

it("recommends no connection an AI may not use", async () => {
    const { user } = openWindow((world) => (world.environment.stage = "Production"));
    await screen.findByText(/ist in PPTB als Production eingetragen/);
    await user.click(screen.getByRole("button", { name: "Mit KI nutzen" }));
    expect(screen.getByText(/^Stell deine Frage/)).not.toHaveTextContent("Contoso");
});

it("copies an example, and says so", async () => {
    const { user, copied, guide } = await openGuide();
    const example = "Welche Plugins in diesem Projekt laufen, wenn sich eine Firma ändert?";
    await user.click(guide.getByRole("button", { name: example }));
    expect(copied).toEqual([example]);
    expect(guide.getByRole("status")).toHaveTextContent("Kopiert.");
    await user.click(guide.getByRole("button", { name: /^claude mcp add/ }));
    expect(guide.getByRole("status")).toHaveTextContent("Führe ihn in einem Terminal aus");
    await user.click(guide.getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
});

it("selects the text when the copying fails, so that the user can do it", async () => {
    const { user, guide } = await openGuide({ isRefused: true });
    await user.click(guide.getByRole("button", { name: /^claude mcp add/ }));
    expect(guide.getByRole("status")).toHaveTextContent("drücke also Strg+C.");
    expect(getSelection()?.toString()).toMatch(/^claude mcp add .+TOKEN"$/);

    await user.click(guide.getByRole("button", { name: "Schließen" }));
    await user.click(screen.getByRole("button", { name: "Mit KI nutzen" }));
    expect(screen.queryByText(/drücke also Strg\+C/)).toBeNull();
});
