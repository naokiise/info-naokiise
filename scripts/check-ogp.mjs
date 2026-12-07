// Check OGP / Twitter Card meta tags in the built site (dist/).
// Usage: node scripts/check-ogp.mjs
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import sharp from "sharp";

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const SITE = "https://naokiise.com";

if (!existsSync(dist)) {
  console.error("dist/ not found. Run `npm run build` first.");
  process.exit(1);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".html")) out.push(p);
  }
  return out;
}

const decode = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function metas(html) {
  const tags = {};
  const re = /<meta\s+(?:property|name)="(og:[^"]+|twitter:[^"]+)"\s+content="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) tags[m[1]] = decode(m[2]);
  return tags;
}

const pageUrl = (file) => {
  const rel = relative(dist, file).split(sep).join("/").replace(/index\.html$/, "");
  return `${SITE}/${rel}`;
};

const localFile = (imgUrl) => {
  try {
    const u = new URL(imgUrl);
    if (u.origin !== SITE) return null;
    return join(dist, decodeURIComponent(u.pathname));
  } catch {
    return null;
  }
};

const pages = walk(dist).sort();
const report = [];
let pass = 0;

for (const file of pages) {
  const html = readFileSync(file, "utf8");
  const t = metas(html);
  const issues = [];
  const url = pageUrl(file);

  for (const key of ["og:title", "og:type", "og:image", "og:url", "twitter:card", "twitter:image"]) {
    if (!t[key]) issues.push(`missing ${key}`);
  }
  for (const key of ["og:image", "og:url", "twitter:image"]) {
    if (t[key] && !/^https?:\/\//.test(t[key])) issues.push(`${key} is not absolute`);
  }
  if (t["og:url"] && t["og:url"] !== url) issues.push(`og:url mismatch (${t["og:url"]} != ${url})`);
  if (!t["og:image:alt"]) issues.push("missing og:image:alt");

  let img = null;
  if (t["og:image"]) {
    const f = localFile(t["og:image"]);
    if (!f || !existsSync(f)) {
      issues.push(`og:image file not found (${t["og:image"]})`);
    } else {
      const size = statSync(f).size;
      img = { bytes: size, format: null, width: null, height: null };
      if (/\.svg$/i.test(f)) img.format = "svg";
      else {
        try {
          const md = await sharp(f).metadata();
          img.format = md.format;
          img.width = md.width;
          img.height = md.height;
        } catch {
          issues.push("og:image is not a readable image");
        }
      }
      if (img.format === "svg") issues.push("og:image is SVG (X/Facebook cannot render it)");
      if (img.format === "gif") issues.push("og:image is GIF (some clients show only a still frame)");
      if (img.width && img.height && (img.width < 200 || img.height < 200))
        issues.push(`og:image too small (${img.width}x${img.height}, min 200x200)`);
      if (size > 5 * 1024 * 1024) issues.push(`og:image too large (${(size / 1024 / 1024).toFixed(1)}MB, X max 5MB)`);
    }
  }

  if (issues.length === 0) pass++;
  report.push({ url, tags: t, issues, img });
}

// Print
for (const r of report) {
  const icon = r.issues.length === 0 ? "PASS" : r.issues.some((i) => i.startsWith("missing")) ? "FAIL" : "WARN";
  console.log(`${icon}  ${r.url}`);
  const t = r.tags;
  if (t["og:title"]) console.log(`      og:title   = ${t["og:title"]}`);
  if (t["og:image"]) console.log(`      og:image   = ${t["og:image"]}${r.img?.width ? ` (${r.img.width}x${r.img.height}, ${r.img.format})` : ""}`);
  for (const i of r.issues) console.log(`      - ${i}`);
}

console.log(`\n${pass}/${report.length} pages passed; ${report.length - pass} page(s) have issues.`);

// Tag presence summary
const keys = ["og:title", "og:description", "og:type", "og:url", "og:site_name", "og:image", "og:image:alt", "twitter:card", "twitter:image", "twitter:image:alt"];
console.log("\nTag coverage:");
for (const k of keys) {
  const n = report.filter((r) => r.tags[k]).length;
  console.log(`  ${k.padEnd(18)} ${n}/${report.length}`);
}
