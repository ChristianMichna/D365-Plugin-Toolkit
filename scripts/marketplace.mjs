// Writes marketplace/<MARKETPLACE_KEY>/ with the archive the ToolBox installs and the registry.json that lists it. `wrangler deploy` puts it on Cloudflare.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * @typedef {object} Manifest
 * @property {string} name
 * @property {string} version
 * @property {string} displayName
 * @property {string} description
 * @property {string} license
 * @property {{ name: string }[]} contributors
 * @property {Record<string, unknown>} features
 * @property {string[]} files
 */

/** @returns {Manifest} */
function readManifest() {
    const parsed = /** @type {unknown} */ (JSON.parse(readFileSync("package.json", "utf8")));
    return /** @type {Manifest} */ (parsed);
}

/** @param {string[]} args */
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

/**
 * The version of package.json with the number of commits as its last number: every newer commit is an update, and nobody has to raise it.
 * @param {string} version
 */
function versionOfCommit(version) {
    if (!/\d$/.test(version)) throw new Error(`The version ${version} in package.json has to end in a number.`);
    // A build server may fetch only the newest commit. The count would start again at 1, and the ToolBox would offer no update.
    if (git("rev-parse", "--is-shallow-repository") === "true") git("fetch", "--quiet", "--unshallow", "origin");
    return version.replace(/\d+$/, git("rev-list", "--count", "HEAD"));
}

const key = process.env.MARKETPLACE_KEY ?? "";
// The ToolBox cannot sign in to a private marketplace, so the address is all that keeps others out. It also logs the address, for some users to its makers,
// and hides only words of 32 or more characters there.
if (!/^[a-zA-Z0-9]{32,}$/.test(key)) throw new Error("Set MARKETPLACE_KEY to at least 32 random letters and digits. It becomes a part of the address.");
if (!existsSync("dist/index.html")) throw new Error("dist/index.html is missing. Run `npm run build` first.");

const source = readManifest();
const manifest = { ...source, version: versionOfCommit(source.version) };
const archive = `${manifest.name}-${manifest.version}.tar.gz`;
const target = join("marketplace", key);
rmSync("marketplace", { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const staging = mkdtempSync(join(tmpdir(), "marketplace-"));
try {
    for (const entry of [...source.files, "LICENSE"]) cpSync(entry, join(staging, entry), { recursive: true });
    writeFileSync(join(staging, "package.json"), JSON.stringify(manifest, null, 4));
    execFileSync("tar", ["-czf", join(target, archive), "-C", staging, "."]);
} finally {
    rmSync(staging, { recursive: true, force: true });
}

const { name: id, displayName: name, description, version, license, features } = manifest;
const authors = manifest.contributors.map((contributor) => contributor.name);
const tool = { id, name, description, authors, version, downloadUrl: archive, license, features, status: "active" };
writeFileSync(join(target, "registry.json"), JSON.stringify({ tools: [tool] }, null, 4));
console.log(`Packed ${archive}.`);
