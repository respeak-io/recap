# Recap Sync Client

The official client for syncing a product repo's `docs/` folder to its Recap
project. It ships as part of the [`@respeak/recap`](../../packages/cli) npm package
(`recap push` / `recap diff`), run via `npx -y @respeak/recap@latest`, so product
repos no longer carry copy-pasted sync scripts — fixes propagate by version bump.

Doc **content** still lives in each product repo as a `docs/` folder (markdown +
a `sync.json` manifest). This client only reads that folder and reconciles it
with the server.

## Commands

```bash
# Preview what a sync would change — reads only, writes nothing.
npx @respeak/recap diff ./05_end_user_docs --api-key rd_xxx

# Sync the folder to its project (declarative: anything not in sync.json is deleted).
npx @respeak/recap push ./05_end_user_docs --api-key rd_xxx
```

| Option | Default | Notes |
| --- | --- | --- |
| `<docsDir>` | — | Folder containing `sync.json` (and `en/`, `de/`, `media/`). |
| `--url <url>` | `https://docs.respeak.io` | Base URL; use `http://localhost:3000` for local dev. |
| `--api-key <key>` | `$RECAP_API_KEY` | Org API key (`rd_…`), created under **API Keys** in the dashboard. |
| `--dry-run` (push) | — | Same as `diff`. |
| `--exit-code` (diff) | off | Exit `1` when drift is found (default: `diff` is informational and exits `0`). |
| `-v, --verbose` (diff) | off | Print the text that differs for each changed article. |

## What it does

1. **Validate** `sync.json` against the folder: every referenced file must exist,
   keywords stay within the server limits (20 per chapter/article, 40 chars
   each), and article slugs are unique across chapters (error → abort, before
   anything is uploaded); orphan `.md` files are reported as warnings.
2. **Upload media** in `media/` (images): files are matched to the remote by name
   and content (sha256). New files are uploaded, unchanged ones reused, and
   changed ones uploaded again under a new URL, keeping the alt text set in the
   dashboard. The server sends the hashes; an image without one (older server,
   unreadable file) is downloaded and hashed by the client. If that fails too, the
   image is left alone with a warning. Image width/height are set from the file
   header. Local `media/<file>`
   references in markdown are rewritten to the returned URLs.
3. **Process each markdown file**: strip the leading H1 (the title comes from the
   manifest), **rewrite relative `.md` cross-links to public slug URLs**
   (`[t](../05_multichat/02_trigger.md#step)` → `[t](/<project_slug>/trigger#step)`),
   and swap `media/<file>` paths for the uploaded URLs.
4. **Sync** the full structure via `PUT /api/v1/projects/:slug/sync`. Chapters are
   matched by `slug`, articles by `slug` + `language` (so moving an article to
   another chapter moves it); anything not in the payload is **deleted**. The
   whole payload is validated before any write, and a failed write aborts the
   sync with an error. Omitting `keywords` preserves them; `[]` clears them.
5. **Clean up media** (full push only): remote images no longer in local
   `media/`, and old versions of changed ones, are deleted, unless their URL still
   appears in the pushed content or in a chapter body that only exists remotely.
   Skipped with `--only` / `--no-prune`, and when there is no `media/` folder.

`diff` reports the same picture without mutating: structural drift, per-article
content changes, unresolved cross-links, images that are missing on either side
or have different content, and
project-metadata differences. Content is compared by rendering each local file
through the **same** markdown→Tiptap converter the server uses (`@respeak/recap/markdown`),
so an unedited article is byte-identical to the published `content_text` and
reports as in sync — formatting (lists, tables, steps, image alt) never shows up
as phantom drift. Pass `--verbose` to print the text that changed per article.

## Cross-links

Source files link to each other with repo-relative paths so they stay navigable
in the editor and on GitHub. On the site, articles live at `/<project_slug>/<slug>`
(flat, by slug). The client builds a `file_path → slug` map from the manifest
(articles **and** chapter `_index` files) and rewrites each `.md` link against
its source file's directory, preserving any `#fragment`. `http(s)://`, `mailto:`,
in-page `#…` and absolute `/…` links are left untouched; unresolved `.md` links
are left as-is and printed as a warning. This rewrite is client-side because only
the client knows the source file tree.

## `sync.json` manifest

```jsonc
{
  "project_slug": "respeak-dialog-platform",
  "languages": ["en", "de"],          // default ["en", "de"]; "en" is the default language
  "name": "Respeak Dialog Platform",
  "subtitle": "…",
  "translations": { "de": { "name": "…", "subtitle": "…" } },
  "website_url": "https://example.com", // optional; linked from every docs page
  "chapters": [
    {
      "slug": "getting-started",
      "title": "Getting Started",
      "group": "Basics",
      "order": 0,
      "description": "…",
      "content": {                      // per-language chapter intro (_index.md)
        "en": "en/01_getting-started/_index.md",
        "de": "de/01_erste-schritte/_index.md"
      },
      "keywords": ["onboarding", "…"],
      "translations": {
        "de": { "title": "Erste Schritte", "group": "Grundlagen", "description": "…" }
      },
      "articles": [
        {
          "slug": "sign-in",            // shared across languages
          "en": { "title": "Sign In", "file": "en/01_getting-started/01_sign-in.md", "description": "…", "keywords": ["login"] },
          "de": { "title": "Anmelden", "file": "de/01_erste-schritte/01_anmelden.md", "description": "…", "keywords": ["login"] }
        }
      ]
    }
  ]
}
```

Notes:

- `website_url` accepts http(s) URLs only. Omitting it keeps the stored value (it
  can also be set in the dashboard); `""` removes the link.
- The default-language (`en`) chapter `content` is sent **inline** and persisted
  directly by the sync endpoint. Other languages go to `translations.<lang>.content`.
- `translations` is chapter-level (sidebar title/group/description + intro);
  article language variants are separate per-language entries under each article.
- Chapter `order` sets the sidebar order. Within a chapter, article order follows
  the array.

## Using it from a product repo

Run the published CLI directly with `npx` — product repos no longer need any
checked-in sync script. Syncs are run manually, so updates are deliberate:

```bash
export RECAP_API_KEY=rd_xxx   # org API key from the dashboard → API Keys

# Preview drift (reads only, writes nothing)
npx -y @respeak/recap@latest diff ./05_end_user_docs

# Sync the folder to its project
npx -y @respeak/recap@latest push ./05_end_user_docs
```

Pin to an exact version (e.g. `@respeak/recap@0.3.0`) instead of `@latest` for
reproducible runs. There is intentionally no GitHub Action / CI wrapper — docs are
synced by hand so a publish is always a conscious step.

## Publishing the CLI

`@respeak/recap` is published manually from `packages/cli`:

```bash
cd packages/cli
npm publish            # publishConfig sets --access public; prepublishOnly rebuilds via tsc
```

Bump `packages/cli/package.json` `version` and the `.version(...)` in
`src/index.ts` together before publishing.

## Future / not yet built

- **Server-side `slug:` link scheme** (`[t](slug:foo)` → `/<project_slug>/foo`):
  documented option, deferred. The file-relative rewrite above stays client-side
  regardless, since the server has no knowledge of the source file tree.
- **Video media**: the API supports video upload, but there is no local-file →
  `[project-video:<id>]` mapping yet, so the client handles images only.
