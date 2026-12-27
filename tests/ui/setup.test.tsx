import { act, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { HELPER_VERSION } from "../../src/core/helper";
import { openProject, openWindow, result } from "../support/openWindow";

const BIN = "C:\\Source\\Contoso\\Sales\\bin\\Debug\\net462";

test("leads from an empty environment to the first form", async () => {
    const { click, user, world } = openWindow();
    expect(await screen.findByRole("button", { name: "Ordner wählen" })).toBeDisabled();
    await click("Helfer installieren");
    expect(await screen.findByText("Installiert")).toBeVisible();
    expect(world.helper).toBe(HELPER_VERSION);
    await click("Ordner wählen");
    // The list stands open, so that nobody takes the first class for the one they came for.
    await screen.findByRole("group", { name: "Was läuft" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Was läuft" })).toBeNull();
    await click("ApproveOpportunity");
    await click(/^CleanPhone/);
    expect(screen.getByRole("heading", { name: "CleanPhone" })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Contoso\.Sales\.dll gebaut \d\d:\d\d/ })).toBeVisible();
    expect(screen.getByText("Contoso")).toBeVisible();
});

test("the setup names the project that is open", async () => {
    const { click } = await openProject();
    await click(/^Contoso\.Sales\.dll/);
    const project = within(screen.getByRole("region", { name: "Dein Plugin-Projekt" }));
    expect(project.getByText("Contoso.Sales")).toBeVisible();
    expect(project.queryByText(/^Wähle den Ordner/)).toBeNull();
});

test("takes the helper out of the environment again", async () => {
    const { click, world } = await openProject();
    await click(/Contoso$/);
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
    // Back from the window in which they have built.
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("heading", { name: "ApproveOpportunity" })).toBeVisible();
    expect(screen.getByText(/aus der Custom API con_ApproveOpportunity/)).toBeVisible();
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
    expect(await screen.findByRole("heading", { name: "CloseCase" })).toBeVisible();
    await click(/^Contoso\.Service\.dll/);
    await click("Weiter");
    await click(/^Contoso\.Service\.dll/);
    await click(/^Contoso\.Sales/);
    await click("Weiter");
    expect(await screen.findByRole("heading", { name: "ApproveOpportunity" })).toBeVisible();
});

test("the runs of another project are not in the way", async () => {
    const { click, start } = await openProject((world) => {
        world.files.set("C:\\Source\\Contoso\\Service\\Contoso.Service.csproj", { text: "Microsoft.CrmSdk.CoreAssemblies", changedAt: 1 });
        world.files.set("C:\\Source\\Contoso\\Service\\bin\\Debug\\net462\\Contoso.Service.dll", { text: "Contoso.Service", changedAt: 1 });
        world.classes["Contoso.Service"] = ["Contoso.Service.CloseCase"];
    }, "Contoso.Sales");
    await start("Framework 2027");
    await click(/^Contoso\.Sales\.dll/);
    await click(/^Contoso\.Service/);
    await click("Weiter");
    expect(await screen.findByRole("heading", { name: "CloseCase" })).toBeVisible();
    expect(result().getByRole("heading", { name: "Noch nicht gelaufen" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Frühere Läufe" })).toBeNull();
});

test("ends the run that waits at a breakpoint when another project is opened, and asks for the class again", async () => {
    const { click, pickRecord, host } = await openProject((world) => {
        world.files.set("C:\\Source\\Contoso\\Service\\Contoso.Service.csproj", { text: "Microsoft.CrmSdk.CoreAssemblies", changedAt: 1 });
        world.files.set("C:\\Source\\Contoso\\Service\\bin\\Debug\\net462\\Contoso.Service.dll", { text: "Contoso.Service", changedAt: 1 });
        world.classes["Contoso.Service"] = ["Contoso.Service.CloseCase", "Contoso.Service.OpenCase"];
    }, "Contoso.Sales");
    await pickRecord("Target", "Framework 2027");
    await click("Haltepunkt in Zeile 10");
    await click(/^Starten, hält an/);
    await screen.findByRole("heading", { name: /^Angehalten in Zeile 10/ });
    await click(/^Contoso\.Sales\.dll/);
    await click(/^Contoso\.Service/);
    await click("Weiter");
    expect(await screen.findByRole("group", { name: "Was läuft" })).toBeVisible();
    expect(screen.queryByText(/hält in Zeile|Angehalten/)).toBeNull();
    await expect.poll(() => host.localPrograms()).toBe(0);
});

test("says nothing of the classes before the environment has told what calls them", async () => {
    let answer = () => {};
    const { click, host } = openWindow((world) => (world.helper = HELPER_VERSION));
    const getJson = host.client.getJson.bind(host.client);
    host.client.getJson = async (url) => {
        if (url.startsWith("sdkmessageprocessingsteps")) await new Promise<void>((resolve) => (answer = resolve));
        return getJson(url);
    };
    await click("Ordner wählen");
    expect(await screen.findByText(/^Contoso\.Sales\.dll/)).toBeVisible();
    expect(screen.queryByText(/keine Plug-in-Klasse/)).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Bei" })).toBeNull();
    answer();
    expect(await screen.findByRole("group", { name: "Was läuft" })).toBeVisible();
});

test("names the files the build lacks", async () => {
    await openProject((world) => world.files.delete(`${BIN}\\Contoso.Pricing.dll`));
    expect(screen.getByText(/Dem Build fehlen Dateien.*Contoso\.Pricing/)).toBeVisible();
});

test("speaks the language the user has chosen, also the next time", async () => {
    const { user, host } = await openProject();
    await user.selectOptions(screen.getByRole("combobox", { name: "Sprache" }), "English");
    expect(screen.getByRole("heading", { name: "Not run yet" })).toBeVisible();
    expect(await host.localStore.get("language")).toBe("en");
});

describe("when PPTB gives the window another connection", () => {
    test("everything starts anew there", async () => {
        const { host, start } = await openProject();
        await start("Framework 2027");
        act(() => host.connect({ id: "fabrikam", address: "https://fabrikam.example", name: "Fabrikam", stage: "Production" }));
        expect(await screen.findByText(/„Fabrikam“ ist in PPTB als Production eingetragen/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Starten" })).toBeNull();
        act(() => host.connect({ id: "adatum", address: "https://adatum.example", name: "Adatum", stage: "Dev" }));
        expect(await screen.findByRole("button", { name: "Ordner wählen" })).toBeVisible();
        expect(screen.getByText("Adatum")).toBeVisible();
    });

    test("nothing changes when it is still the same one", async () => {
        const { host, user, world } = await openProject();
        await user.type(screen.getByRole("textbox", { name: "Comment" }), "bleibt");
        act(() => host.connect({ ...world.environment }));
        // Not at once: PPTB is asked first.
        await act(() => Promise.resolve());
        expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("bleibt");
    });
});
