/** The window on the demo, and the ways a test looks at it. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect } from "vitest";
import { createFakeHost } from "../../src/adapters/fake/fakeHost";
import { demoWorld, type FakeWorld } from "../../src/adapters/fake/demoWorld";
import { HELPER_VERSION } from "../../src/core/helper";
import { App } from "../../src/ui/App";

export function openWindow(change: (world: FakeWorld) => void = () => {}) {
    const world = demoWorld();
    change(world);
    const host = createFakeHost(world);
    const user = userEvent.setup();
    render(<App host={host} locale="de" />);
    const click = async (name: string | RegExp) => user.click(await screen.findByRole("button", { name }));
    return { world, host, user, click };
}

/** With the helper there and the project open. @param project Its name, where there are several. */
export async function openProject(prepare: (world: FakeWorld) => void = () => {}, project?: string) {
    const opened = openWindow((world) => {
        world.helper = HELPER_VERSION;
        prepare(world);
    });
    await opened.click("Ordner wählen");
    if (project) await opened.click(new RegExp(`^${project}`));
    await screen.findByRole("button", { name: "Starten" });
    /** Another class, or another of its steps. */
    const choose = async (name: RegExp) => {
        const list = within(screen.getByRole("heading", { level: 1 })).getByRole("button");
        if (list.getAttribute("aria-expanded") === "false") await opened.user.click(list);
        await opened.user.click(within(screen.getByRole("group", { name: "Was läuft" })).getByRole("button", { name }));
    };
    const pickRecord = async (input: string, record: string) => {
        await opened.click(new RegExp(`^${input}: (?!Wert entfernen)`));
        await opened.click(new RegExp(`^${record}`));
    };
    /** Changes one of the values below the record. Without a new one it only picks it. */
    const change = async (name: string, value?: string) => {
        await opened.user.click(await columns().findByRole("button", { name: new RegExp(`^${name}`) }));
        if (value !== undefined) await opened.user.keyboard(value);
    };
    /** Starts what is entered, and waits until it has ended. */
    const run = async () => {
        await opened.click(/^(Starten|Ausführen|Aufruf erneut)/);
        await waitFor(() => expect(result().getByRole("heading")).toHaveTextContent(/^(Absturz|Ohne Fehler|Der Lauf)/));
    };
    /** A trial run for one of the opportunities. */
    const start = async (record: "Framework 2027" | "Service contract") => {
        await pickRecord("Target", record);
        await run();
    };
    /** With an earlier run. The newest one is the first. */
    const compare = async (which = 0) => {
        if (!screen.queryByRole("group", { name: "Frühere Läufe" })) await opened.click("Frühere Läufe");
        await opened.user.click(screen.getAllByRole("button", { name: "Vergleichen" })[which]!);
    };
    return { ...opened, choose, pickRecord, change, run, start, compare };
}

/** How the run in view has ended, or where it waits. */
export const result = () => within(within(screen.getByRole("main")).getByRole("status"));
/** All values of the record, or all columns of a new one. */
export const columns = () => within(screen.getByRole("region", { name: /^(Alle Werte|Spalten)$/ }));
export const details = () => within(screen.getByRole("region", { name: "Einzelheiten" }));
/** Of a variable at the line in view, a change or an output. */
export const value = (name: string) => details().getByText(name).closest("dt")?.nextElementSibling?.textContent;
/** The line in view, with what stands beside it. */
export const currentLine = () => screen.getAllByRole("listitem").find((line) => line.getAttribute("aria-current") === "step")?.textContent;
export const inputs = () => within(screen.getByRole("complementary", { name: "Eingaben" }));
/** What is known of the class, in the bar above everything. */
export const bar = () => within(screen.getByRole("region", { name: "Plugin" }));
/** The earlier runs. They have to be open. */
export const runs = () =>
    within(screen.getByRole("group", { name: "Frühere Läufe" })).getAllByRole("button", { name: /^(Absturz|Erfolgreich|Fehlgeschlagen)/ });
