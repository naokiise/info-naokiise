// Build a local OGP preview page from the built site (dist/).
// Shows how each page's link card looks on X, Facebook and Slack-style unfurls.
// Usage: node scripts/ogp-preview.mjs [output.html]
// Env: PREVIEW_ORIGIN (default http://127.0.0.1:4321) — where dist/ is being served.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const outFile = resolve(process.argv[2] ?? join(root, "tmp", "ogp-preview.html"));
const ORIGIN = (process.env.PREVIEW_ORIGIN ?? "http://127.0.0.1:4321").replace(/\/$/, "");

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
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function metas(html) {
  const tags = {};
  const re = /<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/g;
  let m;
  while ((m = re.exec(html))) tags[m[1]] = decode(m[2]);
  return tags;
}

const pages = walk(dist)
  .sort()
  .map((file) => {
    const html = readFileSync(file, "utf8");
    const t = metas(html);
    const rel = relative(dist, file).split(sep).join("/").replace(/index\.html$/, "");
    const path = "/" + rel;
    const titleTag = html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "";
    const image = t["og:image"] ?? "";
    // Load from the local preview server so the cards show this build (not the live site).
    let localImage = "";
    if (image) {
      try {
        const u = new URL(image);
        localImage = u.origin === "https://naokiise.com" ? `${ORIGIN}${u.pathname}` : image;
      } catch {
        localImage = `${ORIGIN}${image}`;
      }
    }
    const issues = [];
    for (const k of ["og:title", "og:type", "og:image", "og:url", "twitter:card", "twitter:image"]) {
      if (!t[k]) issues.push(k);
    }
    return {
      path,
      url: t["og:url"] ?? `https://naokiise.com${path}`,
      title: t["og:title"] ?? titleTag,
      titleSrc: t["og:title"] ? "og:title" : "<title>",
      description: t["og:description"] ?? t["description"] ?? "",
      image: localImage,
      tags: t,
      issues,
    };
  });

const card = (p) => `
  <section class="page" id="${esc(p.path)}">
    <header class="page-head">
      <div>
        <h2>${esc(p.path)}</h2>
        <a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>
      </div>
      <div class="badges">${p.issues.length ? `<span class="badge warn">missing: ${p.issues.map(esc).join(", ")}</span>` : `<span class="badge ok">tags OK</span>`}</div>
    </header>

    <div class="grid">
      <div>
        <p class="label">X (Twitter) — summary_large_image</p>
        <div class="x-card">
          ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : `<div class="noimg">no og:image</div>`}
          <div class="x-body">
            <p class="x-domain">naokiise.com</p>
            <p class="x-title">${esc(p.title)}</p>
            <p class="x-desc">${esc(p.description)}</p>
          </div>
        </div>
      </div>

      <div>
        <p class="label">Facebook</p>
        <div class="fb-card">
          ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : `<div class="noimg">no og:image</div>`}
          <div class="fb-body">
            <p class="fb-domain">NAOKIISE.COM</p>
            <p class="fb-title">${esc(p.title)}</p>
            <p class="fb-desc">${esc(p.description)}</p>
          </div>
        </div>
      </div>

      <div>
        <p class="label">Slack / Discord unfurl</p>
        <div class="slack-card">
          <div class="slack-body">
            <p class="slack-title">${esc(p.title)}</p>
            <p class="slack-desc">${esc(p.description)}</p>
            <p class="slack-domain">naokiise.com</p>
          </div>
          ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : `<div class="noimg">no og:image</div>`}
        </div>
      </div>
    </div>

    <details>
      <summary>meta tags（title source: ${esc(p.titleSrc)}）</summary>
      <table>
        ${Object.entries(p.tags)
          .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
          .join("")}
      </table>
    </details>
  </section>`;

const missingTitle = pages.filter((p) => !p.tags["og:title"]).length;

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>OGP preview — naokiise.com</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 20px 80px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif; background: #f2f2f2; color: #111; }
  .wrap { max-width: 1180px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .meta { font-size: 12px; color: #666; margin: 0 0 20px; }
  .note { font-size: 12px; background: #fff; border: 1px solid #e3e3e3; border-radius: 10px; padding: 10px 14px; margin: 0 0 24px; line-height: 1.6; }
  .page { background: #fff; border: 1px solid #e5e5e5; border-radius: 14px; padding: 18px 20px 14px; margin: 0 0 20px; }
  .page-head { display: flex; gap: 12px; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; margin-bottom: 14px; }
  .page-head h2 { font-size: 14px; margin: 0 0 2px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; }
  .page-head a { font-size: 11px; color: #0a66c2; text-decoration: none; word-break: break-all; }
  .badges { display: flex; gap: 6px; }
  .badge { font-size: 11px; border-radius: 999px; padding: 3px 9px; white-space: nowrap; }
  .badge.ok { background: #e7f6ec; color: #137333; }
  .badge.warn { background: #fdecea; color: #a50e0e; max-width: 420px; overflow: hidden; text-overflow: ellipsis; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; margin-bottom: 12px; }
  .label { font-size: 11px; color: #666; margin: 0 0 6px; text-transform: uppercase; letter-spacing: .04em; }
  img { display: block; width: 100%; height: 100%; object-fit: cover; background: #ddd; }
  .noimg { display: flex; align-items: center; justify-content: center; background: #eee; color: #999; font-size: 12px; min-height: 120px; }
  .x-card { max-width: 520px; border: 1px solid #cfd9de; border-radius: 16px; overflow: hidden; background: #fff; }
  .x-card img { aspect-ratio: 2 / 1; }
  .x-body { padding: 10px 12px 12px; }
  .x-domain { margin: 0 0 2px; font-size: 12px; color: #536471; }
  .x-title { margin: 0 0 2px; font-size: 15px; font-weight: 700; line-height: 1.3; }
  .x-desc { margin: 0; font-size: 14px; color: #536471; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .fb-card { max-width: 520px; border: 1px solid #dadde1; overflow: hidden; background: #fff; }
  .fb-card img { aspect-ratio: 1.91 / 1; }
  .fb-body { padding: 10px 12px 12px; background: #f2f3f5; }
  .fb-domain { margin: 0 0 3px; font-size: 11px; color: #606770; letter-spacing: .02em; }
  .fb-title { margin: 0 0 3px; font-size: 16px; font-weight: 600; line-height: 1.25; }
  .fb-desc { margin: 0; font-size: 13px; color: #606770; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .slack-card { max-width: 520px; display: grid; grid-template-columns: 1fr 96px; border-left: 4px solid #1d9bd1; padding: 4px 0 4px 12px; gap: 8px; }
  .slack-title { margin: 0 0 2px; font-size: 14px; font-weight: 700; color: #1264a3; line-height: 1.3; }
  .slack-desc { margin: 0 0 4px; font-size: 12px; color: #616061; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .slack-domain { margin: 0; font-size: 11px; color: #868686; }
  .slack-card img { border-radius: 4px; aspect-ratio: 1; }
  details { margin-top: 4px; }
  summary { font-size: 12px; color: #666; cursor: pointer; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
  th, td { text-align: left; vertical-align: top; padding: 3px 6px; border-top: 1px solid #eee; word-break: break-all; }
  th { width: 150px; color: #888; font-weight: 500; white-space: nowrap; }
</style>
</head>
<body>
<div class="wrap">
  <h1>OGP preview</h1>
  <p class="meta">naokiise.com — ${pages.length} pages · ${missingTitle} page(s) missing <code>og:title</code> (fallback: &lt;title&gt;) · images from ${esc(ORIGIN)}</p>
  <p class="note">
    実際のSNS表示を再現した目安です。外部サービス（X Card Validator 等）での検証はデプロイ後に公開URLで行えます。<br>
    <code>og:title</code> が無いページはプラットフォームが <code>&lt;title&gt;</code> で補完しますが、OGP仕様上は非推奨です。
  </p>
  ${pages.map(card).join("\n")}
</div>
</body>
</html>`;

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, html, "utf8");
console.log(`Wrote ${outFile} (${pages.length} pages, ${missingTitle} missing og:title)`);
