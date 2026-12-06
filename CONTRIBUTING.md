# Contributing

## Build and test

```bash
npm install
npm run build
npm run test
npm run lint
```

## Compatibility

- **Node:** Use Node 26 for development (pinned in `.nvmrc`; run `nvm use`). CI and publishing read the same `.nvmrc`. The published packages still support Node 20+ at runtime.
- **Browsers:** Output is ES2020; works in current Chrome, Firefox, Safari, Edge and other ES2020‑capable environments.
- **React:** `>=17` (peer). Next.js: `>=13` (peer).
- **React Native:** `>=0.72` with React `>=18` (peers of `@xrayradar/react-native`).

## Versioning and releases

- **Strategy:** All packages share the same version (e.g. `0.1.0`). Versions are bumped together.
- **Publishing:** Releases are published to npm by the [Publish workflow](.github/workflows/publish.yml) when a GitHub Release is published, using npm Trusted Publishing (no token). Follow [PUBLISHING.md](PUBLISHING.md) for the steps, adding a new package, and fixing a failed publish.
- **Published packages:** `@xrayradar/core`, `@xrayradar/node`, `@xrayradar/browser`, `@xrayradar/react`, `@xrayradar/nextjs`, `@xrayradar/react-native`. The root `package.json` is `private` and is never published.
