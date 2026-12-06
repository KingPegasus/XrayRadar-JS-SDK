#!/usr/bin/env node
/**
 * Publishes every workspace package whose version is not on npm yet.
 * Used by .github/workflows/publish.yml; see PUBLISHING.md.
 *
 * - Versions already on npm are skipped, so re-running after a partial failure
 *   publishes only what is missing (npm never accepts the same version twice).
 * - A failure in one package does not stop the others; the script exits 1 at the end.
 * - For a GitHub release, the tag must be v<root package.json version>.
 *
 * Usage: node scripts/publish.mjs [--dry-run]
 */
import { spawnSync } from "child_process";
import { readFileSync, readdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const rootVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

// A release tag that does not match package.json would publish the wrong version.
if (process.env.GITHUB_EVENT_NAME === "release") {
  const tag = process.env.GITHUB_REF_NAME;
  if (tag !== `v${rootVersion}`) {
    console.error(`Release tag ${tag} does not match package.json version ${rootVersion} (expected v${rootVersion}).`);
    process.exit(1);
  }
}

const packages = readdirSync(join(root, "packages"))
  .map((dir) => join(root, "packages", dir, "package.json"))
  .filter((path) => existsSync(path))
  .map((path) => JSON.parse(readFileSync(path, "utf8")))
  .filter((pkg) => !pkg.private);

const failed = [];
for (const { name, version } of packages) {
  if (await isPublished(name, version)) {
    console.log(`skip     ${name}@${version} (already on npm)`);
    continue;
  }
  console.log(`publish  ${name}@${version}${dryRun ? " (dry run)" : ""}`);
  const args = ["publish", "-w", name, "--access", "public", ...(dryRun ? ["--dry-run"] : [])];
  const result = spawnSync("npm", args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) failed.push(`${name}@${version}`);
}

if (failed.length) {
  console.error(`\nFailed: ${failed.join(", ")}. Fix the cause, then re-run the workflow: published versions are skipped.`);
  process.exit(1);
}

/** Asks the registry directly (no npm cache), so a version published seconds ago is seen. */
async function isPublished(name, version) {
  const res = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}/${version}`, {
    headers: { "Cache-Control": "no-cache", Accept: "application/json" },
  });
  if (res.status === 200) return true;
  if (res.status === 404) return false;
  throw new Error(`Registry returned ${res.status} for ${name}@${version}`);
}
