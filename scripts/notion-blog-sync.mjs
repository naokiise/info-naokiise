// Pull blog posts from the Notion database and write one Markdown file per post
// into src/content/blog/ (content collection "blog"). Images are downloaded to
// public/images/blog/ and referenced by absolute path.
//
// Env: NOTION_TOKEN (read from .env if present).
// Usage: node scripts/notion-blog-sync.mjs   (or: npm run blog)
//
// The database is shared with the "website" integration in Notion. If it is not
// shared, the script warns and exits 0 so a build never breaks.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";

const root = resolve(import.meta.dirname, "..");
loadEnv(join(root, ".env"));

const DATA_SOURCE_ID = "42879420-52c3-80fa-96e1-000b6015f723"; // data source "blog"

// Sites that allow being framed (no X-Frame-Options / CSP frame-ancestors).
// A bookmark or embed pointing at one of these is rendered as an <iframe>.
const SITE_EMBEDS = ["massmoca.org"];
const NOTION_VERSION = "2025-09-03";
const OUT_DIR = join(root, "src/content/blog");
const IMAGE_DIR = join(root, "public/images/blog");
const VIDEO_DIR = join(root, "public/videos/blog");

const TOKEN = process.env.NOTION_TOKEN;
if (!TOKEN) {
  console.log("[blog-sync] NOTION_TOKEN not set — keeping existing posts");
  process.exit(0);
}

// 1) Database → data source (Notion 2025 API splits them)
const dsId = await dataSourceId();
if (!dsId) {
  console.warn("[blog-sync] database not accessible — keeping existing posts");
  process.exit(0);
}

// 2) Query every page
const pages = [];
let cursor;
do {
  const res = await notion(`/data_sources/${dsId}/query`, {
    method: "POST",
    body: JSON.stringify({ page_size: 100, start_cursor: cursor }),
  });
  if (!res.ok) {
    console.warn(`[blog-sync] query failed (${res.status}) — keeping existing posts`);
    process.exit(0);
  }
  const data = await res.json();
  pages.push(...data.results);
  cursor = data.has_more ? data.next_cursor : undefined;
} while (cursor);

// 3) Each page → Markdown file
const posts = [];
const usedSlugs = new Set();
for (const page of pages) {
  const p = page.properties ?? {};
  const title = propText(findProp(p, "title")) || "";
  if (!title.trim()) continue;

  const published = publishedProp(p);
  if (published === false) continue;

  const date = dateOf(p, page);
  let slug = slugOf(p, title);
  // Two posts with the same title must not overwrite each other.
  if (usedSlugs.has(slug)) slug = `${slug}-${page.id.replace(/-/g, "").slice(0, 6)}`;
  usedSlugs.add(slug);
  const description = propText(findProp(p, "rich_text", /(description|excerpt|summary|概要|説明)/i));
  const tags = Object.values(p).find((v) => v?.type === "multi_select")?.multi_select?.map((o) => o.name) ?? [];

  const body = await renderBody(page.id);

  posts.push({ slug, date, title: title.trim(), description, tags, body });
}

// 4) Write files; prune posts that no longer exist in Notion
const keep = new Set();
let changed = false;
for (const post of posts) {
  const file = join(OUT_DIR, `${post.slug}.md`);
  keep.add(`${post.slug}.md`);
  const front = [
    "---",
    `title: ${JSON.stringify(post.title)}`,
    `date: ${post.date}`,
    ...(post.description ? [`description: ${JSON.stringify(post.description)}`] : []),
    `tags: ${JSON.stringify(post.tags)}`,
    "---",
    "",
    post.body.trim(),
    "",
  ].join("\n");
  mkdirSync(OUT_DIR, { recursive: true });
  if (readIfExists(file) !== front) {
    writeFileSync(file, front);
    changed = true;
  }
}

mkdirSync(OUT_DIR, { recursive: true });
for (const name of readdirSync(OUT_DIR)) {
  if (!name.endsWith(".md") || keep.has(name)) continue;
  unlinkSync(join(OUT_DIR, name));
  changed = true;
  console.log(`[blog-sync] removed ${name} (not in Notion)`);
}

// Drop images that no longer belong to any post (only files this script created).
const usedImages = new Set();
for (const post of posts) {
  for (const match of post.body.matchAll(/\/images\/blog\/([\w.-]+)/g)) usedImages.add(match[1]);
}
if (existsSync(IMAGE_DIR)) {
  for (const name of readdirSync(IMAGE_DIR)) {
    if (!name.startsWith("notion-") || usedImages.has(name)) continue;
    unlinkSync(join(IMAGE_DIR, name));
    changed = true;
    console.log(`[blog-sync] removed unused image ${name}`);
  }
}

// Astro's content cache keeps entries for files that disappeared, so a removed
// post would still be built. Clear it on every build (prebuild), where a full
// re-sync is cheap. During dev we keep the cache: the dev server watches the
// Markdown files itself and a deleted cache can make it miss new posts.
if (process.env.npm_lifecycle_event === "prebuild") {
  invalidateContentCache();
} else if (changed) {
  console.log("[blog-sync] dev run — kept Astro content cache (npm run build refreshes it)");
}

console.log(`[blog-sync] wrote ${posts.length} post(s) to src/content/blog/`);

// ── helpers ──
async function notion(path, init = {}) {
  return fetch(`${process.env.NOTION_API_BASE || "https://api.notion.com/v1"}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(60000),
  });
}

// The "blog" database is inline in a Notion page, so lookup by database id is not
// reliable: use the known data source id, then fall back to a search by title.
async function dataSourceId() {
  if (process.env.BLOG_DATA_SOURCE_ID) return process.env.BLOG_DATA_SOURCE_ID;

  const known = await notion(`/data_sources/${DATA_SOURCE_ID}`);
  if (known.ok) return DATA_SOURCE_ID;

  const res = await notion("/search", {
    method: "POST",
    body: JSON.stringify({ query: "blog", page_size: 50 }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const title = (r) => (r.title ?? []).map((t) => t.plain_text).join("").trim();
  return data.results?.find((r) => r.object === "data_source" && /^blog$/i.test(title(r)))?.id ?? null;
}

function findProp(props, type, nameRe) {
  for (const [name, value] of Object.entries(props)) {
    if (value?.type !== type) continue;
    if (!nameRe || nameRe.test(name)) return value;
  }
  return undefined;
}
function propText(prop) {
  const arr = prop?.title ?? prop?.rich_text ?? [];
  return arr.map((t) => t.plain_text).join("").replace(/\s*\n\s*/g, " ").trim();
}
function publishedProp(props) {
  const prop = Object.entries(props).find(
    ([name, v]) => v?.type === "checkbox" && /(publish|公開|posted|掲載)/i.test(name),
  )?.[1];
  return prop ? Boolean(prop.checkbox) : true;
}
function dateOf(props, page) {
  const prop = Object.values(props).find((v) => v?.type === "date")?.date;
  const raw = prop?.start || page.created_time;
  const d = new Date(raw);
  return Number.isNaN(d.valueOf()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}
function slugOf(props, title) {
  const explicit = propText(
    Object.entries(props).find(([name, v]) => v?.type === "rich_text" && /(slug|スラッグ)/i.test(name))?.[1],
  );
  if (explicit) return sanitize(explicit);
  // Same rule as src/lib/slug.ts
  return sanitize(title);
}
function sanitize(text) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "post"
  );
}

// Notion blocks → Markdown
async function renderBody(pageId) {
  const out = [];
  await walk(pageId, 0, out);
  return out.join("\n");
}

async function walk(blockId, depth, out) {
  const blocks = await children(blockId);
  let prevList = false;
  for (const b of blocks) {
    const type = b.type;
    const data = b[type] ?? {};
    const rt = data.rich_text ?? [];
    const indent = "  ".repeat(depth);
    const isList = type === "bulleted_list_item" || type === "numbered_list_item" || type === "to_do";
    // Lists are written line by line; everything else is separated by a blank line.
    if (prevList && !isList) out.push("");
    prevList = isList;

    switch (type) {
      case "paragraph": {
        const text = mdInline(rt);
        if (text) out.push(`${indent}${text}`, "");
        break;
      }
      case "heading_1":
        out.push(`# ${mdInline(rt)}`, "");
        break;
      case "heading_2":
        out.push(`## ${mdInline(rt)}`, "");
        break;
      case "heading_3":
        out.push(`### ${mdInline(rt)}`, "");
        break;
      case "bulleted_list_item":
        out.push(`${indent}- ${mdInline(rt)}`);
        break;
      case "numbered_list_item":
        out.push(`${indent}1. ${mdInline(rt)}`);
        break;
      case "to_do":
        out.push(`${indent}- [${data.checked ? "x" : " "}] ${mdInline(rt)}`);
        break;
      case "quote":
      case "callout":
        out.push(`${indent}> ${mdInline(rt)}`, "");
        break;
      case "code":
        out.push("```" + (data.language ?? ""), rt.map((t) => t.plain_text).join(""), "```", "");
        break;
      case "divider":
        out.push("---", "");
        break;
      case "image": {
        const src = await downloadImage(b);
        if (src) {
          const caption = mdInline(data.caption ?? []);
          out.push(`![](${src})`, "", ...(caption ? [`*${caption}*`, ""] : []));
        }
        break;
      }
      case "embed": {
        const url = data.url || data.external?.url || "";
        if (!url) break;
        const embed = embedSrc(url) ?? (isSiteEmbed(url) ? { src: url, site: true } : null);
        if (embed) {
          out.push(frame(embed.src, { audio: embed.audio, site: embed.site, title: "Embedded content" }), "");
        } else {
          out.push(`[${hostname(url)}](${url})`, "");
        }
        break;
      }
      case "bookmark": {
        const url = data.external?.url || data.url || "";
        if (!url) break;
        // Allowlisted sites are framed; anything else keeps the works-link convention.
        if (isSiteEmbed(url)) {
          out.push(frame(url, { site: true, title: "Embedded content" }), "");
        } else {
          out.push(`[${hostname(url)}](${url})`, "");
        }
        break;
      }
      case "video": {
        const external = data.external?.url || data.url || "";
        if (external) {
          const embed = embedSrc(external);
          if (embed) {
            out.push(frame(embed.src, { title: "Video" }), "");
          } else {
            out.push(`[${hostname(external)}](${external})`, "");
          }
          break;
        }
        const src = await downloadVideo(b);
        if (src) {
          out.push(
            `<video class="post__video" src="${escapeAttr(src)}" controls playsinline preload="metadata"></video>`,
            "",
          );
        }
        break;
      }
      default:
        break;
    }
    if (b.has_children && depth < 3 && type !== "child_page" && type !== "child_database") {
      await walk(b.id, isList ? depth + 1 : 0, out);
    }
  }
  if (prevList) out.push("");
}

async function children(blockId) {
  const out = [];
  let cursor;
  do {
    const qs = `page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`;
    const res = await notion(`/blocks/${blockId}/children?${qs}`);
    if (!res.ok) throw new Error(`Notion blocks ${blockId}: ${res.status}`);
    const data = await res.json();
    out.push(...data.results);
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return out;
}

function mdInline(rt) {
  return rt
    .map((t) => {
      let s = String(t.plain_text).replace(/\n/g, "  \n");
      const a = t.annotations ?? {};
      if (a.code) s = "`" + s + "`";
      if (a.bold) s = `**${s}**`;
      if (a.italic) s = `_${s}_`;
      if (a.strikethrough) s = `~~${s}~~`;
      if (t.href) s = `[${s}](${t.href})`;
      return s;
    })
    .join("");
}

async function downloadImage(block) {
  const img = block.image;
  const url = img?.type === "external" ? img.external.url : img?.file?.url;
  if (!url) return "";
  let ext = ".png";
  try {
    ext = (extname(new URL(url).pathname) || ".png").toLowerCase();
  } catch {}
  if (!/^\.(png|jpe?g|gif|webp|avif|svg)$/.test(ext)) ext = ".png";
  let stable = url;
  try {
    stable = new URL(url).pathname;
  } catch {}
  const name = `notion-${createHash("sha1").update(stable).digest("hex").slice(0, 16)}${ext}`;
  const dest = join(IMAGE_DIR, name);
  if (!existsSync(dest)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(300000) });
      if (!res.ok) throw new Error(String(res.status));
      mkdirSync(IMAGE_DIR, { recursive: true });
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      console.warn(`[blog-sync] image skipped (${e.message})`);
      return "";
    }
  }
  return `/images/blog/${name}`;
}

async function downloadVideo(block) {
  const v = block.video;
  const url = v?.file?.url || v?.external?.url;
  if (!url) return "";
  let ext = ".mp4";
  try {
    ext = (extname(new URL(url).pathname) || ".mp4").toLowerCase();
  } catch {}
  if (!/^\.(mp4|webm|mov|m4v)$/.test(ext)) ext = ".mp4";
  let stable = url;
  try {
    stable = new URL(url).pathname;
  } catch {}
  const name = `notion-${createHash("sha1").update(stable).digest("hex").slice(0, 16)}${ext}`;
  const dest = join(VIDEO_DIR, name);
  if (!existsSync(dest)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(600000) });
      if (!res.ok) throw new Error(String(res.status));
      mkdirSync(VIDEO_DIR, { recursive: true });
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    } catch (e) {
      console.warn(`[blog-sync] video skipped (${e.message})`);
      return "";
    }
  }
  return `/videos/blog/${name}`;
}

// Embeddable providers: pass the source through in the form their iframe player expects.
function embedSrc(url) {
  let m;
  if ((m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/))) {
    return { src: `https://www.youtube.com/embed/${m[1]}` };
  }
  if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/))) {
    return { src: `https://player.vimeo.com/video/${m[1]}` };
  }
  if ((m = url.match(/open\.spotify\.com\/(track|album|playlist|episode|show)\/([\w]+)/))) {
    return { src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, audio: true };
  }
  if (/soundcloud\.com\//.test(url)) {
    return { src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}`, audio: true };
  }
  if (/figma\.com\/(?:file|design|proto)\//.test(url)) {
    return { src: `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(url)}` };
  }
  if ((m = url.match(/docs\.google\.com\/presentation\/d\/([\w-]+)/))) {
    return { src: `https://docs.google.com/presentation/d/${m[1]}/embed` };
  }
  if ((m = url.match(/docs\.google\.com\/spreadsheets\/d\/([\w-]+)/))) {
    return { src: `https://docs.google.com/spreadsheets/d/${m[1]}/preview` };
  }
  return null;
}

function isSiteEmbed(url) {
  return SITE_EMBEDS.some((host) => hostname(url) === host || hostname(url).endsWith(`.${host}`));
}

function frame(src, { audio = false, site = false, title = "" } = {}) {
  const className = `embed${audio ? " embed--audio" : ""}${site ? " embed--site" : ""}`;
  return (
    `<div class="${className}">` +
    `<iframe src="${escapeAttr(src)}" title="${escapeAttr(title)}" loading="lazy" ` +
    `allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen ` +
    `referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
  );
}

function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function escapeAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

function readIfExists(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function invalidateContentCache() {
  for (const store of [join(root, "node_modules/.astro/data-store.json"), join(root, ".astro/data-store.json")]) {
    if (!existsSync(store)) continue;
    unlinkSync(store);
    console.log("[blog-sync] cleared Astro content cache");
  }
}
