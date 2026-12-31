#!/usr/bin/env node
// Builds one static page per language from site/index.html (English) and
// site/locales/<locale>.json, so every language has its own URL, canonical,
// hreflang set, social card and structured data, without running scripts.
//
//   node scripts/generate-site-pages.mjs          write site/<locale>/index.html, the
//                                                 English head block and sitemap.xml
//   node scripts/generate-site-pages.mjs --check  fail if any of them are out of date
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ORIGIN = "https://agentrinse.com";
const OG_LOCALE = {
  en: "en_US",
  "zh-CN": "zh_CN",
  "zh-TW": "zh_TW",
  ja: "ja_JP",
  ko: "ko_KR",
  es: "es_ES",
  fr: "fr_FR",
  de: "de_DE",
  ru: "ru_RU",
};
// Short code shown beside the language picker.
const BADGE = { "zh-CN": "简", "zh-TW": "繁" };

const site = new URL("../site/", import.meta.url);
const read = (path) => readFileSync(new URL(path, site), "utf8");
const check = process.argv.includes("--check");
const problems = [];

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const quote = (text) => escape(text).replace(/"/g, "&quot;");
// Joins the card title and tagline in the alt text.
const stop = (locale) => (/^(zh|ja)/.test(locale) ? "。" : ". ");
const pageUrl = (locale) => (locale === "en" ? `${ORIGIN}/` : `${ORIGIN}/${locale}/`);

let source = read("index.html");
const locales = [...source.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
for (const locale of locales) if (!OG_LOCALE[locale]) problems.push(`${locale}: no og:locale`);

// Share cards are content-addressed: agentrinse[-<locale>]-<first 12 hex of SHA-256>.png.
const cards = readdirSync(new URL("social/", site));
function card(locale) {
  const tag = locale === "en" ? "" : `${locale}-`;
  const found = cards.filter((file) =>
    new RegExp(`^agentrinse-${tag}[a-f0-9]{12}\\.png$`).test(file),
  );
  if (found.length !== 1)
    problems.push(`${locale}: expected one share card, found ${found.length}`);
  return `${ORIGIN}/social/${found[0]}`;
}

// The block between the locale markers is owned by this script on every page.
function localeBlock(locale) {
  const links = [
    `<link rel="canonical" href="${pageUrl(locale)}" />`,
    `<link rel="alternate" hreflang="x-default" href="${pageUrl("en")}" />`,
    ...locales.map((l) => `<link rel="alternate" hreflang="${l}" href="${pageUrl(l)}" />`),
    `<meta property="og:url" content="${pageUrl(locale)}" />`,
    `<meta property="og:locale" content="${OG_LOCALE[locale]}" />`,
    ...locales
      .filter((l) => l !== locale)
      .map((l) => `<meta property="og:locale:alternate" content="${OG_LOCALE[l]}" />`),
  ];
  return `<!-- locale:start -->\n${links.join("\n")}\n<!-- locale:end -->`;
}
const BLOCK = /<!-- locale:start -->[\s\S]*?<!-- locale:end -->/;
if (!BLOCK.test(source)) problems.push("index.html: missing <!-- locale:start --> block");
source = source.replace(BLOCK, localeBlock("en"));

// Closing index of the element whose opening tag ends at `from`.
function closing(html, from, tag) {
  const pattern = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
  pattern.lastIndex = from;
  for (let depth = 1, m; (m = pattern.exec(html));) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return [m.index, pattern.lastIndex];
  }
  throw new Error(`unclosed <${tag}>`);
}

// Same contract as the old client-side translator: {n} places the nth code, svg
// or link from the English markup, **text** is bold, everything else is text.
function translateInner(inner, text, key) {
  const slots = [];
  for (const m of inner.matchAll(/<(code|svg|a)\b[^>]*>/g)) {
    const [, end] = closing(inner, m.index + m[0].length, m[1]);
    slots.push([m.index, inner.slice(m.index, end)]);
  }
  slots.sort((a, b) => a[0] - b[0]);
  return text
    .split(/(\{\d+\}|\*\*.*?\*\*)/)
    .map((part) => {
      if (/^\{\d+\}$/.test(part)) {
        const slot = slots[Number(part.slice(1, -1))];
        if (!slot) problems.push(`${key}: no slot for ${part}`);
        return slot?.[1] ?? "";
      }
      if (part.startsWith("**")) return `<b>${escape(part.slice(2, -2))}</b>`;
      return escape(part);
    })
    .join("");
}

function translateBody(html, copy, locale) {
  const out = [];
  let at = 0;
  for (const m of html.matchAll(/<(\w+)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>/g)) {
    const [tag, key] = [m[1], m[2]];
    const start = m.index + m[0].length;
    if (start < at) continue;
    const [end] = closing(html, start, tag);
    if (!copy[key]) problems.push(`${locale}: missing "${key}"`);
    out.push(html.slice(at, start), translateInner(html.slice(start, end), copy[key] ?? "", key));
    at = end;
  }
  return out.join("") + html.slice(at);
}

function setMeta(html, attribute, name, value) {
  const pattern = new RegExp(`(<meta\\s+${attribute}="${name}"\\s+content=")[^"]*(")`);
  if (!pattern.test(html)) problems.push(`index.html: no ${name}`);
  return html.replace(pattern, (_, before, after) => before + quote(value) + after);
}

function render(locale) {
  const copy = JSON.parse(read(`locales/${locale}.json`));
  const title = `AgentRinse — ${copy.title}`;
  const image = card(locale);
  let html = source
    .replace(BLOCK, localeBlock(locale))
    .replace(/<title>[^<]*<\/title>/, `<title>${escape(title)}</title>`);
  html = setMeta(html, "name", "description", copy.description);
  for (const [attribute, prefix] of [
    ["property", "og"],
    ["name", "twitter"],
  ]) {
    html = setMeta(html, attribute, `${prefix}:title`, title);
    html = setMeta(html, attribute, `${prefix}:description`, copy.social);
    html = setMeta(html, attribute, `${prefix}:image`, image);
    html = setMeta(
      html,
      attribute,
      `${prefix}:image:alt`,
      `${title}${stop(locale)}${copy.tagline}`,
    );
  }
  html = html.replace(
    /(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/,
    (_, open, json, close) => {
      const data = JSON.parse(json);
      for (const node of data["@graph"]) {
        node.url = pageUrl(locale);
        node.inLanguage = locale;
        if (node["@type"] === "SoftwareApplication") {
          node.description = copy.description;
          node.image = image;
        }
      }
      return open + JSON.stringify(data) + close;
    },
  );
  const [head, body] = html.split("</head>");
  html = `${head}</head>${translateBody(body, copy, locale)}`;
  const labels = { copied: copy.copied, failed: copy.failed, light: copy.light, dark: copy.dark };
  for (const [name, value] of Object.entries(labels)) {
    html = html.replace(
      new RegExp(`data-label-${name}="[^"]*"`),
      `data-label-${name}="${quote(value)}"`,
    );
  }
  return html
    .replace(/(<html\s+lang=")en"/, `$1${locale}"`)
    .replace(/(<option value="en" lang="en")( selected)?/, "$1")
    .replace(`<option value="${locale}" lang="${locale}"`, `$& selected`)
    .replace(
      /(<span aria-hidden="true" id="locale-code">)[^<]*/,
      `$1${BADGE[locale] ?? locale.toUpperCase()}`,
    )
    .replace(/(<select id="language" aria-label=")[^"]*"/, `$1${quote(copy.language)}"`)
    .replace(/(<button id="theme" type="button" aria-label=")[^"]*"/, `$1${quote(copy.light)}"`)
    .replace(/(<div class="tabs" role="tablist" aria-label=")[^"]*"/, `$1${quote(copy.method)}"`)
    .replace(/(<svg class="heart"[^>]*aria-label=")[^"]*"/, `$1${quote(copy.love)}"`)
    .replace(
      /\b(href|src)="(?!https?:|mailto:|#|\/|data:)([^"]+)"/g,
      (_, name, path) => `${name}="/${path}"`,
    );
}

// Formats like the rest of the repository so --check compares formatted output.
const scratch = mkdtempSync(join(tmpdir(), "agentrinse-pages-"));
const oxfmt = fileURLToPath(new URL("../node_modules/.bin/oxfmt", import.meta.url));
function formatted(html) {
  const file = join(scratch, "index.html");
  writeFileSync(file, html);
  execFileSync(oxfmt, ["--write", file], { stdio: "ignore" });
  return readFileSync(file, "utf8");
}

function emit(path, text) {
  let now = "";
  try {
    now = read(path);
  } catch {
    /* New file. */
  }
  if (now === text) return;
  if (check) problems.push(`${path} is out of date. Run node scripts/generate-site-pages.mjs`);
  else {
    mkdirSync(new URL(path.replace(/[^/]*$/, ""), site), { recursive: true });
    writeFileSync(new URL(path, site), text);
  }
}

try {
  const english = card("en");
  if (source.split(english).length !== 4)
    problems.push(`index.html must use ${english} for og:image, twitter:image and JSON-LD`);
  emit("index.html", formatted(source));
  for (const locale of locales.filter((l) => l !== "en")) {
    emit(`${locale}/index.html`, formatted(render(locale)));
  }
  const alternates = [["x-default", "en"], ...locales.map((l) => [l, l])]
    .map(
      ([lang, l]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${pageUrl(l)}" />`,
    )
    .join("\n");
  emit(
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${locales.map((l) => `  <url>\n    <loc>${pageUrl(l)}</loc>\n${alternates}\n  </url>`).join("\n")}
</urlset>
`,
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const problem of problems) console.error(problem);
console.log(`${locales.length} languages, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
