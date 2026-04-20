import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const dist = join(__dirname, "dist");
const staticDir = join(__dirname, "static");
const watch = process.argv.includes("--watch");

if (!existsSync(dist)) mkdirSync(dist, { recursive: true });

const banner = `/* poke-grab extension */`;

function copyStatic() {
  copyFileSync(join(staticDir, "manifest.json"), join(dist, "manifest.json"));
  copyFileSync(join(staticDir, "popup.html"), join(dist, "popup.html"));
  const iconSrc = join(staticDir, "icon.png");
  const iconDst = join(dist, "icon.png");
  if (existsSync(iconSrc)) {
    copyFileSync(iconSrc, iconDst);
  }
}

/** 1×1 PNG placeholder if icon missing */
function ensureIcon() {
  const iconSrc = join(staticDir, "icon.png");
  if (existsSync(iconSrc)) return;
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  writeFileSync(iconSrc, Buffer.from(b64, "base64"));
}

const build = async () => {
  ensureIcon();
  await esbuild.build({
    entryPoints: [join(__dirname, "src/background.ts"), join(__dirname, "src/popup.ts")],
    bundle: true,
    outdir: dist,
    format: "esm",
    platform: "browser",
    target: "es2022",
    sourcemap: true,
    banner: { js: banner },
  });
  copyStatic();
};

if (watch) {
  ensureIcon();
  const ctx = await esbuild.context({
    entryPoints: [join(__dirname, "src/background.ts"), join(__dirname, "src/popup.ts")],
    bundle: true,
    outdir: dist,
    format: "esm",
    platform: "browser",
    target: "es2022",
    sourcemap: true,
    banner: { js: banner },
    plugins: [
      {
        name: "copy-static",
        setup(build) {
          build.onEnd(() => {
            copyStatic();
          });
        },
      },
    ],
  });
  await ctx.watch();
  copyStatic();
  console.log("Watching extension…");
} else {
  await build();
  console.log("Built extension to dist/");
}
