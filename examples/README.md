# Examples

These examples import the built package from `../dist/index.js`, so they run from a checkout without installing anything else. They are not part of the npm package.

```sh
npm ci
npm run build
node examples/scan-secrets.mjs
```

- [`scan-secrets.mjs`](scan-secrets.mjs) scans text with `scanText()` and a throwaway git repository with `scanSecrets()`, showing the difference between the tracked-files scan and `--all`. The example key is assembled at run time, so the file holds no credential-shaped text.
