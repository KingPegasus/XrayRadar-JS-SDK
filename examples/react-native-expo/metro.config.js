// Metro config for using the SDK straight from this repo's packages/ folder.
// An app that installs @xrayradar/react-native from npm needs none of this.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, "../..");
const repoModules = path.join(repoRoot, "node_modules");

const config = getDefaultConfig(projectRoot);

// Watch the SDK packages (and the repo's node_modules they resolve through) so edits reload the app.
config.watchFolders = [path.join(repoRoot, "packages"), repoModules];

// The repo root has its own React and React Native (dev and peer dependencies of the SDK).
// Block them so the linked packages use this app's copies: two Reacts break hooks and context.
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sep = "[\\\\/]";
const root = escapeRegExp(repoModules).replace(/\\\\|\//g, sep);
config.resolver.blockList = [new RegExp(`^${root}${sep}(react|react-native|react-dom|@react-native)${sep}.*`)];
config.resolver.nodeModulesPaths = [path.join(projectRoot, "node_modules")];

module.exports = config;
