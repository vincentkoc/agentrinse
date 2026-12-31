import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const site = new URL("../site/", import.meta.url);
const html = readFileSync(new URL("index.html", site), "utf8");
const keys = new Set([...html.matchAll(/data-i18n="([^"]+)"/g)].map((match) => match[1]));
const labels = [
  "language",
  "dark",
  "light",
  "copied",
  "failed",
  "method",
  "love",
  "description",
  "title",
  "tagline",
  "social",
];
const slots: Record<string, number> = {
  review: 2,
  prompt: 3,
  purge: 3,
  first: 2,
  beforeCodex: 1,
  made: 2,
};
const locales = [...html.matchAll(/<option value="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((locale) => locale !== "en");

test.each(locales)("%s has complete copy and preserves command and attribution slots", (locale) => {
  const copy: Record<string, string> = JSON.parse(
    readFileSync(new URL(`locales/${locale}.json`, site), "utf8"),
  );
  expect(Object.keys(copy).sort()).toEqual([...keys, ...labels].sort());
  for (const [key, text] of Object.entries(copy)) {
    expect(text.trim().length, key).toBeGreaterThan(0);
    expect(text.match(/\{\d+\}/g) ?? [], key).toEqual(
      Array.from({ length: slots[key] ?? 0 }, (_, i) => `{${i}}`),
    );
  }
  for (const key of ["comment", "measure", "preview"]) expect(copy[key]).toMatch(/^# [^\r\n]+$/);
});

test("every language page is generated from the English page and its locale", () => {
  const script = new URL("../scripts/generate-site-pages.mjs", import.meta.url);
  expect(() => execFileSync(process.execPath, [fileURLToPath(script), "--check"])).not.toThrow();
});

test("the home page only redirects to languages that have a page", () => {
  const pages = html.match(/const pages = (\[[^\]]+\]);/)?.[1];
  expect(JSON.parse(pages ?? "[]")).toEqual(locales);
});
