import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { HELPER_VERSION } from "../../src/core/helper";
import { openProject, openWindow } from "../support/openWindow";

const BIN = "C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462";

test("leads from an empty environment to the first form", async () => {
    const { click, world } = openWindow();
    expect(await screen.findByRole("button", { name: "Ordner wählen" })).toBeDisabled();
    await click("Helfer installieren");
    expect(await screen.findByText("Installiert")).toBeVisible();
    expect(world.helper).toBe(HELPER_VERSION);
    await click("Ordner wählen");
    expect(await screen.findByRole("heading", { name: "ApproveOpportunity starten" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Contoso\.Sales\.dll gebaut \d\d:\d\d/ })).toBeVisible();
    expect(within(screen.getByRole("group", { name: "Umgebung" })).getByText("Contoso")).toBeVisible();
});

test("takes the helper out of the environment again", async () => {
    const { click, world } = await openProject();
    await click(/^Contoso\.Sales\.dll/);
    await click("Aus der Umgebung entfernen");
    expect(await screen.findByRole("button", { name: "Helfer installieren" })).toBeVisible();
    expect(world.helper).toBeNull();
    // Without it nothing can run.
    expect(screen.queryByRole("button", { name: "Weiter" })).toBeNull();
});

test("does nothing in a production environment", async () => {
    openWindow((world) => (world.environment.stage = "Production"));
    expect(await screen.findByText(/ist in PPTB als Production eingetragen/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ordner wählen" })).toBeNull();
});

test("a helper that is too old can be updated, a newer one asks for a newer tool", async () => {
    const { click } = openWindow((world) => (world.helper = "0.1.0.0"));
    await click("Helfer aktualisieren");
    expect(await screen.findByText("Installiert")).toBeVisible();
    openWindow((world) => (world.helper = "99.0.0.0"));
    expect(await screen.findByText(/Bitte aktualisiere das Tool in PPTB/)).toBeVisible();
});

test("says what to do when nothing is built, and goes on after the build", async () => {
    const { click, world } = openWindow((each) => {
        each.helper = HELPER_VERSION;
        each.files.delete(`${BIN}\\Contoso.Sales.dll`);
    });
    await click("Ordner wählen");
    expect(await screen.findByText(/noch keinen Build/)).toBeVisible();
    world.files.set(`${BIN}\\Contoso.Sales.dll`, { text: "Contoso.Sales", changedAt: Date.now() });
    await click("Erneut versuchen");
    expect(await screen.findByRole("heading", { name: "ApproveOpportunity starten" })).toBeVisible();
});

test("asks which project when there are several, and can change it later", async () => {
    const { click } = openWindow((world) => {
        world.helper = HELPER_VERSION;
        world.files.set("C:\\Source\\Contoso\\Service\\Contoso.Service.csproj", { text: "Microsoft.CrmSdk.CoreAssemblies", changedAt: 1 });
        world.files.set("C:\\Source\\Contoso\\Service\\bin\\Debug\\net462\\Contoso.Service.dll", { text: "Contoso.Service", changedAt: 1 });
        world.classes["Contoso.Service"] = ["Contoso.Service.CloseCase"];
        world.needs = [];
    });
    await click("Ordner wählen");
    await click(/^Contoso\.Service/);
    expect(await screen.findByRole("heading", { name: "CloseCase starten" })).toBeVisible();
    await click(/^Contoso\.Service\.dll/);
    await click("Weiter");
    await click(/^Contoso\.Service\.dll/);
    await click(/^Contoso\.Sales/);
    await click("Weiter");
    expect(await screen.findByRole("heading", { name: "ApproveOpportunity starten" })).toBeVisible();
});

test("names the files the build lacks", async () => {
    await openProject((world) => world.files.delete(`${BIN}\\Contoso.Pricing.dll`));
    expect(screen.getByText(/Dem Build fehlen Dateien.*Contoso\.Pricing/)).toBeVisible();
});

test("speaks the language the user has chosen, also the next time", async () => {
    const { user, host } = await openProject();
    await user.selectOptions(screen.getByRole("combobox", { name: "Sprache" }), "English");
    expect(screen.getByRole("heading", { name: "Run ApproveOpportunity" })).toBeVisible();
    expect(await host.localStore.get("language")).toBe("en");
});
