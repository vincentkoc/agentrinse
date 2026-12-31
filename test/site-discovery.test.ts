import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";

const site = new URL("../site/", import.meta.url);
const text = (name: string) => readFileSync(new URL(name, site), "utf8");
const html = text("index.html");
const home = "https://agentrinse.com/";
const meta = Object.fromEntries(
  [...html.matchAll(/<meta\s+(?:name|property)="([^"]+)"\s+content="([^"]+)"/g)].map((m) => [
    m[1],
    m[2],
  ]),
);

test("search crawlers discover one canonical page without running scripts", () => {
  expect(html).toContain(`<link rel="canonical" href="${home}"`);
  expect(meta["og:url"]).toBe(home);
  expect(meta.robots).toContain("max-image-preview:large");
  expect(text("robots.txt")).toContain(`Sitemap: ${home}sitemap.xml`);
  expect(text("sitemap.xml")).toContain(`<loc>${home}</loc>`);
  expect(text("404.html")).toContain('content="noindex"');
  const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  const graph = JSON.parse(json ?? "null")["@graph"];
  expect(graph).toContainEqual(expect.objectContaining({ "@type": "WebSite", url: home }));
  expect(graph).toContainEqual(
    expect.objectContaining({ "@type": "SoftwareApplication", url: home, image: meta["og:image"] }),
  );
});

test("Open Graph and X use the same large, correctly sized PNG", () => {
  expect(meta["twitter:card"]).toBe("summary_large_image");
  for (const key of ["title", "description", "image", "image:alt"]) {
    expect(meta[`og:${key}`]).toBeTruthy();
    expect(meta[`twitter:${key}`]).toBe(meta[`og:${key}`]);
  }
  const image = new URL(meta["og:image"]!);
  expect(image.href).toMatch(/^https:\/\/agentrinse\.com\/social\/agentrinse-[a-f0-9]{12}\.png$/);
  const png = readFileSync(new URL(image.pathname.slice(1), site));
  expect(meta["og:image:type"]).toBe("image/png");
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  expect([meta["og:image:width"], meta["og:image:height"]]).toEqual(["1200", "630"]);
});

test("only content-addressed social assets opt into immutable caching", () => {
  const rules = text("_headers");
  expect(rules.match(/immutable/g)).toHaveLength(1);
  expect(rules).toMatch(/\/social\/\*\s+Cache-Control: public, max-age=31536000, immutable/);
  for (const file of readdirSync(new URL("social/", site))) {
    const hash = createHash("sha256")
      .update(readFileSync(new URL(`social/${file}`, site)))
      .digest("hex");
    expect(file).toContain(hash.slice(0, 12));
  }
  for (const route of ["/preferences.js", "/locales/*", "/robots.txt", "/sitemap.xml"]) {
    expect(rules).toContain(`${route}\n  Cache-Control: no-cache`);
  }
});

test("the agent index links to the shipped documentation", () => {
  const index = text("llms.txt");
  expect(index).toMatch(/^# AgentRinse\n\n> /);
  expect(html).toContain('href="/llms.txt"');
  expect(text("_headers")).toContain("/llms.txt\n  Cache-Control: no-cache");
  const docs = [
    ...index.matchAll(
      /\(https:\/\/raw\.githubusercontent\.com\/vincentkoc\/agentrinse\/main\/([\w./-]+)\)/g,
    ),
  ].map((m) => m[1]);
  expect(docs).toEqual(expect.arrayContaining(["README.md", "docs/safety.md", "docs/recovery.md"]));
  for (const doc of docs) expect(text(`../${doc}`)).not.toHaveLength(0);
});
