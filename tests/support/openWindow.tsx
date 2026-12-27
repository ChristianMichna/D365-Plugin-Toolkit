/** The window on the demo, and the ways a test looks at it. */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
export async function openProject(change: (world: FakeWorld) => void = () => {}, project?: string) {
    const opened = openWindow((world) => {
        world.helper = HELPER_VERSION;
        change(world);
    });
    await opened.click("Ordner wählen");
    if (project) await opened.click(new RegExp(`^${project}`));
    await screen.findByRole("heading", { name: /starten$/ });
    const pickRecord = async (input: string, record: string) => {
        await opened.click(new RegExp(`^${input}: (?!Wert entfernen)`));
        await opened.click(new RegExp(`^${record}`));
    };
    /** Picks a column for one of the changes. */
    const pickColumn = async (row: number, name: string) => {
        await opened.click(new RegExp(`^Spalte ${row}: `));
        const form = within(screen.getByRole("main"));
        await opened.user.type(form.getByRole("searchbox"), name);
        await opened.user.click(await form.findByRole("button", { name: new RegExp(`^${name}`) }));
    };
    /** A trial run for one of the opportunities. */
    const start = async (record: "Framework 2027" | "Service contract") => {
        await pickRecord("Target", record);
        await opened.click("Probelauf starten");
        await screen.findByRole("status");
    };
    return { ...opened, pickRecord, pickColumn, start };
}

export const result = () => screen.getByRole("status");
/** What is known at the step in view. */
export const values = () => within(screen.getByRole("complementary"));
export const value = (name: string) => values().getByText(name).closest("dt")?.nextElementSibling?.textContent;
/** The line in view, with the values that stand behind it. */
export const currentLine = () => screen.getAllByRole("listitem").find((line) => line.getAttribute("aria-current") === "step")?.textContent;
