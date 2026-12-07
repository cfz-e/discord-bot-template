import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The kit must stay extractable into its own repository as is: it may import only its own modules
// (./x.js inside src/), never the bot (../../../src), never another package.
const srcDir = new URL("../src/", import.meta.url);
const SPECIFIER_RE = /\b(?:import|export)\s[^"'`;]*?from\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s*["']([^"']+)["']/g;

function specifiers(file: string): string[] {
  const text = readFileSync(new URL(file, srcDir), "utf8");
  return [...text.matchAll(SPECIFIER_RE)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

describe("kit boundaries", () => {
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  it("finds the kit sources", () => {
    expect(files).toContain("index.ts");
  });

  for (const file of files) {
    it(`${file} imports only sibling kit modules`, () => {
      for (const spec of specifiers(file)) {
        expect(spec, `${file} imports ${spec}`).toMatch(/^\.\/[a-z0-9-]+\.js$/);
      }
    });
  }

  it("has no dependencies", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as Record<string, unknown>;
    for (const key of ["dependencies", "peerDependencies", "optionalDependencies"]) expect(pkg[key], key).toBeUndefined();
  });
});
