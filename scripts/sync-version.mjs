#!/usr/bin/env node
/**
 * Syncs the root package.json version to all workspace packages.
 * Run after `npm version patch|minor|major` so all packages share the same version.
 */
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = rootPkg.version;

const workspaces = ["core", "node", "browser", "react", "nextjs", "react-native"];
for (const name of workspaces) {
  const path = join(root, "packages", name, "package.json");
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  pkg.version = version;
  writeFileSync(path, JSON.stringify(pkg, null, 2) + "\n");
  console.log(`packages/${name}/package.json → ${version}`);
}

// Every event carries the SDK version, so keep the constants in step with package.json.
const coreSdkPath = join(root, "packages", "core", "src", "sdk.ts");
writeFileSync(
  coreSdkPath,
  readFileSync(coreSdkPath, "utf8").replace(/export const SDK_VERSION = "[^"]*";/, `export const SDK_VERSION = "${version}";`)
);
console.log(`packages/core/src/sdk.ts → ${version}`);

// @xrayradar/react-native needs the core released with it (older cores crash on Hermes),
// so it depends on this version rather than "*".
const rnPkgPath = join(root, "packages", "react-native", "package.json");
const rnPkg = JSON.parse(readFileSync(rnPkgPath, "utf8"));
rnPkg.dependencies["@xrayradar/core"] = `^${version}`;
writeFileSync(rnPkgPath, JSON.stringify(rnPkg, null, 2) + "\n");
console.log(`packages/react-native depends on @xrayradar/core ^${version}`);

// The React Native SDK reports its version in every event; keep it in step.
const rnVersionPath = join(root, "packages", "react-native", "src", "version.ts");
const rnVersion = readFileSync(rnVersionPath, "utf8").replace(
  /export const SDK_VERSION = "[^"]*";/,
  `export const SDK_VERSION = "${version}";`
);
writeFileSync(rnVersionPath, rnVersion);
console.log(`packages/react-native/src/version.ts → ${version}`);
