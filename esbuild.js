// @ts-check
const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");

const watch = process.argv.includes("--watch");
const production = process.env.NODE_ENV === "production";

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  bundle: true,
  platform: "node",
  target: "node18",
  format: "cjs",
  external: ["vscode"],
  sourcemap: !production,
  minify: production,
  logLevel: "info",
};

/** @type {import('esbuild').BuildOptions} */
const webviewConfig = {
  entryPoints: ["src/panel/webview/main.ts"],
  outfile: "dist/webview/main.js",
  bundle: true,
  platform: "browser",
  target: "es2020",
  format: "iife",
  sourcemap: !production,
  minify: production,
  logLevel: "info",
};

function copyStaticAssets() {
  const outDir = path.join(__dirname, "dist", "webview");
  fs.mkdirSync(outDir, { recursive: true });
  for (const file of ["styles.css", "index.html"]) {
    const from = path.join(__dirname, "src", "panel", "webview", file);
    const to = path.join(outDir, file);
    fs.copyFileSync(from, to);
  }
}

async function main() {
  if (watch) {
    const extCtx = await esbuild.context(extensionConfig);
    const webCtx = await esbuild.context(webviewConfig);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    copyStaticAssets();
    // Re-copy static assets whenever they change.
    fs.watch(path.join(__dirname, "src", "panel", "webview"), (_evt, filename) => {
      if (filename === "styles.css" || filename === "index.html") {
        copyStaticAssets();
        console.log(`[watch] copied ${filename}`);
      }
    });
    console.log("[watch] build started");
  } else {
    await Promise.all([esbuild.build(extensionConfig), esbuild.build(webviewConfig)]);
    copyStaticAssets();
    console.log("[build] done");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
