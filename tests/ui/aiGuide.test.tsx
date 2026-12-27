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
    return { user, copied, guide: within(screen.getByRole("dialog", { name: "Mit KI nutzen" })) };
}

it("lists every action under the name an AI calls it by, and the tool under the one PPTB gives it", async () => {
    const { guide } = await openGuide();
    const { enum: actions } = manifest.invocation.prefill.properties.action;
    expect(Object.keys(CATALOGS.de.messages.aiGuide.actions).sort()).toEqual([...actions].sort());
    for (const action of actions) expect(guide.getByText(action)).toBeVisible();
    expect(guide.getByText(displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-"))).toBeVisible();
});

it("shows an example once the action is opened, and copies it", async () => {
    const { user, copied, guide } = await openGuide();
    const example = "In welcher Zeile wird der Rabatt 0, und warum?";
    expect(guide.getByText(example)).not.toBeVisible();
    await user.click(guide.getByText("Zeigt einen Lauf Zeile für Zeile"));
    await user.click(guide.getByRole("button", { name: example }));
    expect(copied).toEqual([example]);
    expect(guide.getByText(/^Kopiert/)).toBeVisible();
    await user.click(guide.getByText("KI verbinden"));
    await user.click(guide.getByRole("button", { name: /^claude mcp add/ }));
    expect(guide.getByText(/Führe ihn in einem Terminal aus/)).toBeVisible();
    await user.click(guide.getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
});

it("selects the text when the copying fails, so that the user can do it", async () => {
    const { user, guide } = await openGuide({ isRefused: true });
    await user.click(guide.getByText("KI verbinden"));
    await user.click(guide.getByRole("button", { name: /^claude mcp add/ }));
    expect(guide.getByText(/drücke also Strg\+C/)).toBeVisible();
    expect(getSelection()?.toString()).toMatch(/^claude mcp add .+TOKEN"$/);

    await user.click(guide.getByRole("button", { name: "Schließen" }));
    await user.click(screen.getByRole("button", { name: "Mit KI nutzen" }));
    expect(screen.queryByText(/drücke also Strg\+C/)).toBeNull();
});
