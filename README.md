# Naoki Ise — Portfolio (Astro)

[naokiise.com/info](https://naokiise.com/info) 向けの Astro サイトです。

## 開発

```bash
npm install
npm run dev
```

http://localhost:4321/info/ でプレビューできます。

## ビルド

```bash
npm run build
npm run preview
```

## 公開

リポジトリ: [github.com/naokiise/info-naokiise](https://github.com/naokiise/info-naokiise)

```bash
npm run deploy
```

`npm run deploy` は `dist/info/` を [naokiise.github.io](https://github.com/naokiise/naokiise.github.io) の `info/` に push し、https://naokiise.com/info/ で公開します。

## 構成

- `src/pages/index.astro` — トップページ
- `src/data/works.md` — 作品・実績データ
- `src/components/` — UI コンポーネント
- `src/styles/global.css` — スタイル

## データ更新

`src/data/works.md` を編集して保存すると、開発サーバーが自動で反映します。
各作品の追加・編集・削除は基本的に `src/data/works.md` で行います。

## ブログ

記事は Notion のデータベースで管理し、ビルド時に Markdown へ同期します。

```bash
npm run blog
```

- Notion の DB → `src/content/blog/*.md`、本文中の画像は `public/images/blog/` にダウンロード
- `npm run build` / `npm run deploy` では `prebuild` で自動実行
- Notion 側で **Published** にチェックが入った記事だけが出力されます
- 同期元: https://naokiise.notion.site/blog-4287942052c380ea8608e9e710c8853c
- DB は Notion の「…」→「コネクト」から integration **website** に共有しておく必要があります
  （共有されていないと `database not accessible` と表示して既存記事を保持したまま終了します）
