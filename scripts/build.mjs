// Build: dist/bundle.mjs (self-contained ES module), dist/requirements.json, dist/config.schema.json.
// The two JSON files are written by discord-bot-spec's generator, which validates them first and
// writes them where package.json "exports" points. Reads only local files. No network.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generate } from "discord-bot-spec/tools";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const common = { bundle: true, format: "esm", platform: "neutral", target: "es2022", charset: "utf8", logLevel: "warning", absWorkingDir: fileURLToPath(root) };

rmSync(new URL("dist/", root), { recursive: true, force: true });
mkdirSync(new URL("dist/", root));

// 1. The bundle runtimes load. Everything is bundled: the output must import nothing.
const bundle = await build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/bundle.mjs", metafile: true, legalComments: "eof" });
for (const [file, out] of Object.entries(bundle.metafile.outputs)) {
  if (out.imports.length > 0) throw new Error(`${file} still imports ${out.imports.map((i) => i.path).join(", ")}`);
}

// 2. The two JSON files, from the same code (src/manifest.ts), bundled in memory without a temp file.
const manifest = await build({ ...common, entryPoints: ["src/manifest.ts"], write: false });
const { buildRequirements, buildConfigSchema } = await import(
  `data:text/javascript;base64,${Buffer.from(manifest.outputFiles[0].contents).toString("base64")}`
);
const out = await generate({ root: fileURLToPath(root), manifest: { buildRequirements, buildConfigSchema } });
console.log(`built dist/ for ${pkg.name} ${pkg.version} (${out.requirementsPath}, ${out.configSchemaPath})`);
