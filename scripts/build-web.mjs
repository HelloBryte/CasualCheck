/**
 * Builds the browser version into `dist/`.
 *
 * The reference data is inlined at build time by scanning `data/` — the same
 * directory scan the CLI does at runtime — so the browser and the command line
 * can never drift onto different rates. Adding next year's JSON file changes
 * both without touching this script.
 *
 *   node scripts/build-web.mjs           build once into dist/
 *   node scripts/build-web.mjs --serve   rebuild on change and serve locally
 */

import { readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dist");
const serve = process.argv.includes("--serve");

function readJsonDirectory(directory) {
  return readdirSync(directory)
    .filter((entry) => entry.endsWith(".json"))
    .sort()
    .map((entry) => ({
      name: entry,
      data: JSON.parse(readFileSync(join(directory, entry), "utf8")),
    }));
}

/** Serves `virtual:datasets` from the contents of data/. */
const datasetPlugin = {
  name: "casualcheck-datasets",
  setup(build) {
    build.onResolve({ filter: /^virtual:datasets$/ }, () => ({
      path: "virtual:datasets",
      namespace: "casualcheck-datasets",
    }));

    build.onLoad({ filter: /.*/, namespace: "casualcheck-datasets" }, () => {
      const awards = readJsonDirectory(join(root, "data", "awards", "MA000003"));
      const holidays = readJsonDirectory(join(root, "data", "holidays"));

      return {
        contents:
          `export const awards = ${JSON.stringify(awards)};\n` +
          `export const holidays = ${JSON.stringify(holidays)};\n`,
        loader: "js",
      };
    });
  },
};

const styles = readFileSync(join(root, "src", "web", "styles.css"), "utf8");

const html = `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CasualCheck — Fair Work pay verifier</title>
<meta name="description" content="Check a fortnight of hospitality shifts against the Fast Food Industry Award (MA000003) — evening and weekend loadings, public holiday rates and minimum engagement.">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🧾</text></svg>">
<style>
${styles}
</style>
</head>
<body>
<div id="root"></div>
<script src="./app.js"></script>
</body>
</html>
`;

const options = {
  entryPoints: [join(root, "src", "web", "main.tsx")],
  bundle: true,
  format: "iife",
  target: ["es2022"],
  jsx: "automatic",
  minify: !serve,
  sourcemap: serve,
  outfile: join(outDir, "app.js"),
  plugins: [datasetPlugin],
  logLevel: "info",
  define: { "process.env.NODE_ENV": serve ? '"development"' : '"production"' },
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "index.html"), html);
// GitHub Pages runs Jekyll by default, which would drop files it does not
// recognise. This opts out.
writeFileSync(join(outDir, ".nojekyll"), "");

if (serve) {
  const context = await esbuild.context(options);
  await context.watch();
  const { hosts, port } = await context.serve({ servedir: outDir, port: 5173 });
  const host = hosts.includes("127.0.0.1") ? "127.0.0.1" : (hosts[0] ?? "localhost");
  process.stdout.write(`\nCasualCheck is running at http://${host}:${port}\n\n`);
} else {
  await esbuild.build(options);
  process.stdout.write(`\nBuilt to dist/ — open dist/index.html or deploy the folder as a static site.\n`);
}
