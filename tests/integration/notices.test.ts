import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (file: string) => readFileSync(file, "utf8");

test("names the licence of everything that travels with the tool", () => {
    const { dependencies, files } = JSON.parse(read("package.json")) as { dependencies: Record<string, string>; files: string[] };
    const notices = read("THIRD-PARTY-NOTICES.md");
    // React brings its scheduler along.
    for (const name of [...Object.keys(dependencies), "scheduler"]) {
        expect(notices).toContain(`\`${name}\``);
        const copyright = /^Copyright.*/m.exec(read(`node_modules/${name}/LICENSE`))?.[0] ?? "no copyright";
        // Those of the fonts go on with a list of their files.
        expect(notices).toContain(copyright.slice(0, 40));
    }
    expect(files).toContain("THIRD-PARTY-NOTICES.md");
});
