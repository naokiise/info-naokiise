// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Use the first <img> of each built page as its OGP / Twitter thumbnail.
 * Runs after static generation, so it works for every page without per-page code.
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
        const escapeAttr = (s) =>
          s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        let injected = 0;
        let kept = 0;
        let noImage = 0;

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

          const url = /^(https?:)?\/\//.test(src)
            ? src.startsWith('//')
              ? `https:${src}`
              : src
            : new URL(src, `${site}/`).href;

          const imgAlt = imgTag.match(/\balt\s*=\s*"([^"]*)"/i)?.[1] ?? '';
          const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
          const alt = escapeAttr(imgAlt.trim() || title);

          const tags =
            `<meta property="og:image" content="${url}">` +
            `<meta property="og:image:alt" content="${alt}">` +
            `<meta name="twitter:image" content="${url}">` +
            `<meta name="twitter:image:alt" content="${alt}">`;

          await writeFile(file, html.replace(/<\/head>/i, `${tags}</head>`), 'utf8');
          injected++;
        }

        logger.info(
          `og:image (first <img>): ${injected} page(s) updated, ${kept} kept existing, ${noImage} page(s) had no <img>`,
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
