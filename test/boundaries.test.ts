import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The bot imports the kit only by its package name, so moving the kit to its own repository and
// depending on a published version changes no bot code.
const srcDir = new URL("../src/", import.meta.url);
const SPECIFIER_RE = /\b(?:import|export)\s[^"'`;]*?from\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s*["']([^"']+)["']/g;

describe("bot → kit boundary", () => {
  for (const file of readdirSync(srcDir).filter((f) => f.endsWith(".ts"))) {
    it(`${file} imports the kit by package name only`, () => {
      const text = readFileSync(new URL(file, srcDir), "utf8");
      for (const m of text.matchAll(SPECIFIER_RE)) {
        const spec = m[1] ?? m[2] ?? m[3]!;
        expect(spec, `${file} imports ${spec}`).toMatch(/^(?:discord-bot-kit|\.\/[a-z0-9-]+\.js)$/);
      }
    });
  }
});
