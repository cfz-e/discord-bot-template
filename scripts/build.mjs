// Build: dist/bundle.mjs (self-contained ES module), dist/requirements.json, dist/config.schema.json.
// Reads only local files and writes only dist/. No network.
import { readFileSync, readdirSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const common = { bundle: true, format: "esm", platform: "neutral", target: "es2022", charset: "utf8", logLevel: "warning", absWorkingDir: root.pathname };

rmSync(new URL("dist/", root), { recursive: true, force: true });
mkdirSync(new URL("dist/", root));

// 1. The bundle runtimes load. Everything is bundled: the output must import nothing.
const bundle = await build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/bundle.mjs", metafile: true, legalComments: "eof" });
for (const [file, out] of Object.entries(bundle.metafile.outputs)) {
  if (out.imports.length > 0) throw new Error(`${file} still imports ${out.imports.map((i) => i.path).join(", ")}`);
}

// 2. The two JSON files, generated from the same code (src/manifest.ts), without writing a temp file.
const manifest = await build({ ...common, entryPoints: ["src/manifest.ts"], write: false });
const { buildRequirements, buildConfigSchema, migrationEntry } = await import(
  `data:text/javascript;base64,${Buffer.from(manifest.outputFiles[0].contents).toString("base64")}`
);

const migrations = [];
for (const name of readdirSync(new URL("migrations/", root)).filter((f) => f.endsWith(".sql")).sort()) {
  migrations.push(await migrationEntry(`migrations/${name}`, readFileSync(new URL(`migrations/${name}`, root), "utf8")));
}

const write = (name, value) => writeFileSync(new URL(`dist/${name}`, root), `${JSON.stringify(value, null, 2)}\n`);
write("requirements.json", buildRequirements({ version: pkg.version, migrations }));
write("config.schema.json", buildConfigSchema());
console.log(`built dist/ for ${pkg.name} ${pkg.version}`);
