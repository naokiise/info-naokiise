// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

/**
 * OGP:
 * - use each page's first <img> as og:image / twitter:image
 * - render it as a 1200x630 JPEG so every platform (X, Facebook, Slack...) can show it
 */
function ogImageFromFirstImg() {
  let site = 'https://naokiise.com';
  return {
    name: 'og-image-from-first-img',
    hooks: {
      'astro:config:done': ({ config }) => {
        if (config.site) site = String(config.site).replace(/\/$/, '');
      },
      'astro:build:done': async ({ pages, dir, logger }) => {
        const root = fileURLToPath(dir);
        const ogDir = path.join(root, '_og');
        const escapeAttr = (s) =>
          s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        let injected = 0;
        let kept = 0;
        let noImage = 0;
        let converted = 0;
        let reused = 0;
        let failed = 0;

        // Turn a page image into a 1200x630 JPEG under /_og/. Returns the public URL.
        const toOgImage = async (src) => {
          try {
            const u = new URL(src);
            if (u.origin !== site) return null;
            const local = path.join(root, decodeURIComponent(u.pathname));
            if (!existsSync(local)) return null;
            const hash = createHash('sha1').update(src).digest('hex').slice(0, 12);
            const name = `${hash}.jpg`;
            const out = path.join(ogDir, name);
            if (!existsSync(out)) {
              await mkdir(ogDir, { recursive: true });
              await sharp(local)
                .rotate()
                .resize(1200, 630, { fit: 'cover', position: 'centre' })
                .jpeg({ quality: 82 })
                .toFile(out);
              converted++;
            } else {
              reused++;
            }
            return `${site}/_og/${name}`;
          } catch {
            failed++;
            return null;
          }
        };

        for (const { pathname } of pages) {
          const rel = pathname.replace(/^\//, '');
          const file = rel.endsWith('.html')
            ? path.join(root, rel)
            : path.join(root, rel, 'index.html');

          let html;
          try {
            html = await readFile(file, 'utf8');
          } catch {
            continue;
          }

          // Don't override an explicitly set og:image.
          if (/property="og:image"/.test(html)) {
            kept++;
            continue;
          }

          const imgTag = html.match(/<img\b[^>]*>/i)?.[0];
          const src = imgTag?.match(/\bsrc\s*=\s*"([^"]+)"/i)?.[1];
          if (!imgTag || !src || src.startsWith('data:')) {
            noImage++;
            continue;
          }

          const absolute = /^(https?:)?\/\//.test(src)
            ? src.startsWith('//')
              ? `https:${src}`
              : src
            : new URL(src, `${site}/`).href;

          const ogUrl = (await toOgImage(absolute)) ?? absolute;
          const isJpeg = ogUrl.endsWith('.jpg');

          const imgAlt = imgTag.match(/\balt\s*=\s*"([^"]*)"/i)?.[1] ?? '';
          const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
          const alt = escapeAttr(imgAlt.trim() || title);

          const sizeTags = isJpeg
            ? `<meta property="og:image:width" content="1200">` +
              `<meta property="og:image:height" content="630">` +
              `<meta property="og:image:type" content="image/jpeg">`
            : '';

          const tags =
            `<meta property="og:image" content="${ogUrl}">` +
            sizeTags +
            `<meta property="og:image:alt" content="${alt}">` +
            `<meta name="twitter:image" content="${ogUrl}">` +
            `<meta name="twitter:image:alt" content="${alt}">`;

          await writeFile(file, html.replace(/<\/head>/i, `${tags}</head>`), 'utf8');
          injected++;
        }

        logger.info(
          `og:image (first <img> → 1200x630 JPEG): ${injected} page(s) updated ` +
            `(${converted} converted, ${reused} reused, ${failed} failed), ` +
            `${kept} kept existing, ${noImage} page(s) had no <img>`,
        );
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  site: 'https://naokiise.com',
  base: '/',
  integrations: [mdx(), ogImageFromFirstImg()],
  markdown: {
    // Plain monochrome code blocks (matches the site; Shiki's default theme is dark)
    syntaxHighlight: false,
  },
  devToolbar: {
    enabled: false,
  },
});
