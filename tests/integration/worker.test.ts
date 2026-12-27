import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { HELPER_VERSION } from "../../src/core/helper";

test("PPTB starts the program of the same version as the helper", () => {
    const { workers } = JSON.parse(readFileSync("pptb.config.json", "utf8")) as {
        workers: { local: { packageId: string; packageVersion: string; command: string } };
    };
    const { packageId, packageVersion, command } = workers.local;
    expect(packageVersion).toBe(HELPER_VERSION);
    const project = readFileSync("helper/Local/PluginToolkit.Local.csproj", "utf8");
    expect(project).toContain(`<PackageId>${packageId}</PackageId>`);
    expect(project).toContain(`<ToolCommandName>${command}</ToolCommandName>`);
});
