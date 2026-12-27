import { readFile } from "node:fs/promises";
import type { Plugin } from "vite";

const helper = new URL("../helper/Helper/", import.meta.url);
const dll = new URL("bin/Release/net462/PluginToolkit.Helper.dll", helper);

/** Makes the helper the tool brings into an environment available: `import { dll, version } from "virtual:helper"`. */
export function helperFile(): Plugin {
    return {
        name: "helper-file",
        resolveId: (id) => (id === "virtual:helper" ? `\0${id}` : undefined),
        async load(id) {
            if (id !== "\0virtual:helper") return;
            const file = await readFile(dll).catch(() => this.error("The helper is not built yet. Run `npm run helper`, which needs the .NET SDK."));
            const version = /<HelperVersion>([\d.]+)<\/HelperVersion>/.exec(await readFile(new URL("../Directory.Build.props", helper), "utf8"))?.[1];
            if (!version) this.error("Directory.Build.props names no version.");
            return `export const dll = ${JSON.stringify(file.toString("base64"))};\nexport const version = ${JSON.stringify(version)};`;
        },
    };
}
