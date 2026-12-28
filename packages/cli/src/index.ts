#!/usr/bin/env node

import { Command } from "commander";
import ora from "ora";
import { processVideo } from "./ai/pipeline.js";
import { writeMarkdown } from "./output/markdown.js";
import { writeMdx } from "./output/mdx.js";
import { analyzeCodebase } from "./analyze/index.js";
import { recordFeatures } from "./record/index.js";
import { produceOutput } from "./produce/index.js";
import { push as pushDocs, diff as diffDocs, remove as removeDocs } from "./sync/index.js";
import {
  printSkill,
  checkSkill,
  updateSkill,
  DEFAULT_SKILL_PATH,
} from "./skill/index.js";
import { createInterface } from "node:readline/promises";
import { readFileSync } from "node:fs";

// Read the version from package.json (dist/src/index.js -> ../../package.json)
// so `--version` can't drift from what was published.
const { version } = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf-8"),
) as { version: string };

const program = new Command();

program
  .name("recap")
  .description("Generate documentation from product videos")
  .version(version);

// --- Original video-to-docs command (default) ---

program
  .argument("[source]", "Video file path or URL")
  .option("--output <dir>", "Output directory", "./docs")
  .option("-k, --api-key <key>", "Gemini API key (or set GEMINI_API_KEY env var)")
  .option("-f, --format <format>", "Output format: markdown, mdx", "markdown")
  .option("-m, --model <model>", "Gemini model for every step (default: a recommended model per task)")
  .action(async (source: string | undefined, opts: { output: string; apiKey?: string; format: string; model?: string }) => {
    if (!source) {
      program.help();
      return;
    }

    const apiKey = opts.apiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("Error: Gemini API key required. Set GEMINI_API_KEY or use --api-key");
      process.exit(1);
    }

    const spinner = ora("Starting...").start();

    try {
      const doc = await processVideo(source, apiKey, {
        model: opts.model,
        onProgress: (_step, message) => {
          spinner.text = message;
        },
      });

      spinner.text = "Writing files...";
      let files: string[];
      if (opts.format === "mdx") {
        files = await writeMdx(doc, opts.output);
      } else {
        files = await writeMarkdown(doc, opts.output);
      }

      spinner.succeed(`Generated ${files.length} doc(s) in ${opts.output}/`);
      console.log();
      for (const f of files) {
        console.log(`  ${f}`);
      }
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Failed");
      process.exit(1);
    }
  });

// --- analyze command ---

program
  .command("analyze")
  .description("Analyze a codebase and generate a documentation plan file")
  .requiredOption("--codebase <dir>", "Path to the codebase to analyze")
  .requiredOption("--app <url>", "URL of the running app")
  .option("-k, --api-key <key>", "Gemini API key (or set GEMINI_API_KEY)")
  .option("-m, --model <model>", "Gemini model for every step (default: a recommended model per task)")
  .option("-o, --output <path>", "Plan file output path", "./plan.yaml")
  .option("--hints <text>", "Focus hints for feature discovery")
  .action(async (opts, cmd: Command) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("Error: Gemini API key required. Set GEMINI_API_KEY or use --api-key");
      process.exit(1);
    }

    const spinner = ora("Analyzing codebase...").start();

    try {
      const plan = await analyzeCodebase({
        codebaseDir: opts.codebase,
        appUrl: opts.app,
        apiKey,
        model: opts.model,
        hints: opts.hints,
        outputPath: opts.output,
        onProgress: (msg) => { spinner.text = msg; },
      });

      const featureCount = plan.features.length;
      const categories = new Set(plan.features.map((f) => f.category));
      spinner.succeed(`Found ${featureCount} features across ${categories.size} categories`);
      console.log(`\nPlan written to ${opts.output}`);
      console.log("Review the plan, fill in auth credentials, then run:");
      console.log(`  recap record --plan ${opts.output}`);
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Analysis failed");
      process.exit(1);
    }
  });

// --- record command ---

program
  .command("record")
  .description("Record browser walkthroughs from a plan file")
  .requiredOption("--plan <path>", "Path to the plan YAML file")
  .option("-k, --api-key <key>", "Gemini API key (or set GEMINI_API_KEY)")
  .option("-m, --model <model>", "Gemini model for every step (default: a recommended model per task)")
  .option("--concurrency <n>", "Max concurrent recordings", parseInt)
  .action(async (opts, cmd: Command) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("Error: Gemini API key required. Set GEMINI_API_KEY or use --api-key");
      process.exit(1);
    }

    const spinner = ora("Starting recording...").start();

    try {
      const manifest = await recordFeatures({
        planPath: opts.plan,
        apiKey,
        model: opts.model,
        concurrency: opts.concurrency,
        onProgress: (msg) => { spinner.text = msg; },
      });

      const succeeded = Object.values(manifest.features).filter((f) => f.status === "success").length;
      const failed = Object.values(manifest.features).filter((f) => f.status === "failed").length;

      spinner.succeed(`Recording complete: ${succeeded} succeeded, ${failed} failed`);
      if (failed > 0) {
        console.log("\nFailed features:");
        for (const [id, f] of Object.entries(manifest.features)) {
          if (f.status === "failed") console.log(`  ✗ ${id}: ${f.error}`);
        }
      }
      console.log("\nNext step:");
      console.log(`  recap produce --plan ${opts.plan}`);
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Recording failed");
      process.exit(1);
    }
  });

// --- produce command ---

program
  .command("produce")
  .description("Generate narrated videos and text docs from recordings")
  .requiredOption("--plan <path>", "Path to the plan YAML file")
  .option("-k, --api-key <key>", "Gemini API key (or set GEMINI_API_KEY)")
  .option("-m, --model <model>", "Gemini model for every step (default: a recommended model per task)")
  .action(async (opts, cmd: Command) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("Error: Gemini API key required. Set GEMINI_API_KEY or use --api-key");
      process.exit(1);
    }

    const spinner = ora("Starting production...").start();

    try {
      await produceOutput({
        planPath: opts.plan,
        apiKey,
        model: opts.model,
        onProgress: (msg) => { spinner.text = msg; },
      });

      spinner.succeed("Production complete!");
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Production failed");
      process.exit(1);
    }
  });

// --- generate command (convenience wrapper) ---

program
  .command("generate")
  .description("Analyze, record, and produce in one step")
  .requiredOption("--codebase <dir>", "Path to the codebase to analyze")
  .requiredOption("--app <url>", "URL of the running app")
  .option("-k, --api-key <key>", "Gemini API key (or set GEMINI_API_KEY)")
  .option("-m, --model <model>", "Gemini model for every step (default: a recommended model per task)")
  .option("-o, --output <path>", "Plan file path", "./plan.yaml")
  .option("--hints <text>", "Focus hints for feature discovery")
  .option("--concurrency <n>", "Max concurrent recordings", parseInt)
  .option("-y, --yes", "Skip confirmation prompt")
  .action(async (opts, cmd: Command) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("Error: Gemini API key required. Set GEMINI_API_KEY or use --api-key");
      process.exit(1);
    }

    const spinner = ora("Analyzing codebase...").start();

    try {
      // Step 1: Analyze
      const plan = await analyzeCodebase({
        codebaseDir: opts.codebase,
        appUrl: opts.app,
        apiKey,
        model: opts.model,
        hints: opts.hints,
        outputPath: opts.output,
        onProgress: (msg) => { spinner.text = msg; },
      });

      spinner.stop();
      console.log(`\nFound ${plan.features.length} features:`);
      for (const f of plan.features) {
        console.log(`  • ${f.title} (${f.category}) — ${f.steps.length} steps`);
      }
      console.log(`\nPlan saved to ${opts.output}`);

      // Step 2: Confirm (unless --yes)
      if (!opts.yes) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = await rl.question("\nProceed with recording? (y/N) ");
        rl.close();
        if (answer.toLowerCase() !== "y") {
          console.log("Aborted. Edit the plan file and run: recap record --plan " + opts.output);
          return;
        }
      }

      // Step 3: Record
      spinner.start("Recording...");
      await recordFeatures({
        planPath: opts.output,
        apiKey,
        model: opts.model,
        concurrency: opts.concurrency,
        onProgress: (msg) => { spinner.text = msg; },
      });

      // Step 4: Produce
      spinner.text = "Producing...";
      await produceOutput({
        planPath: opts.output,
        apiKey,
        model: opts.model,
        onProgress: (msg) => { spinner.text = msg; },
      });

      spinner.succeed("Done! Check the generated videos and docs.");
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Failed");
      process.exit(1);
    }
  });

// --- push command ---

program
  .command("push")
  .description("Sync a docs folder (sync.json) to its Recap project")
  .argument("<docsDir>", "Path to the docs folder containing sync.json")
  .option("--url <url>", "Recap base URL", "https://docs.respeak.io")
  .option("--api-key <key>", "Recap API key (or set RECAP_API_KEY)")
  .option(
    "--only <selector...>",
    "Push only these chapter or chapter/article slugs (additive — nothing is deleted)",
  )
  .option("--no-prune", "Upsert everything but never delete remote items absent from sync.json")
  .option("--dry-run", "Preview changes without writing (same as `recap diff`)")
  .option("-v, --verbose", "On --dry-run, show the text that differs per article")
  .action(async (
    docsDir: string,
    opts: {
      url: string;
      apiKey?: string;
      only?: string[];
      prune?: boolean;
      dryRun?: boolean;
      verbose?: boolean;
    },
    cmd: Command,
  ) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.RECAP_API_KEY;
    if (!apiKey) {
      console.error("Error: Recap API key required. Set RECAP_API_KEY or use --api-key");
      process.exit(1);
    }

    if (opts.dryRun) {
      // `diff` compares the whole manifest; --only/--no-prune only shape the
      // mutation, so they don't apply to a read-only preview.
      if (opts.only?.length) {
        console.log("Note: --only is ignored with --dry-run (diff always previews the full project).");
      }
      await runDiff({ docsDir, url: opts.url, apiKey, verbose: opts.verbose });
      return;
    }

    const spinner = ora("Starting sync...").start();
    try {
      const { stats, media, warnings } = await pushDocs({
        docsDir,
        url: opts.url,
        apiKey,
        only: opts.only,
        prune: opts.prune,
        onProgress: (msg) => { spinner.text = msg; },
      });
      spinner.succeed(`Synced to ${opts.url}`);
      console.log(
        `  chapters: +${stats.chapters.created} ~${stats.chapters.updated} -${stats.chapters.deleted}`
      );
      console.log(
        `  articles: +${stats.articles.created} ~${stats.articles.updated} -${stats.articles.deleted}` +
          (stats.articles.unchanged !== undefined ? ` (${stats.articles.unchanged} unchanged)` : "")
      );
      console.log(
        `  images:   +${media.uploaded} uploaded, ~${media.replaced} replaced, ${media.reused} unchanged, -${media.deleted} deleted`
      );
      if (opts.only?.length) {
        console.log(`  scope:    ${opts.only.join(", ")} (additive — nothing deleted)`);
      } else if (opts.prune === false) {
        console.log(`  prune:    off (additive — nothing deleted)`);
      }
      for (const w of warnings) console.log(`  ? ${w}`);
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Sync failed");
      process.exit(1);
    }
  });

// --- diff command (preview only) ---

program
  .command("diff")
  .description("Preview differences between a docs folder and its Recap project (changes nothing)")
  .argument("<docsDir>", "Path to the docs folder containing sync.json")
  .option("--url <url>", "Recap base URL", "https://docs.respeak.io")
  .option("--api-key <key>", "Recap API key (or set RECAP_API_KEY)")
  .option("--exit-code", "Exit with status 1 when differences are found")
  .option("-v, --verbose", "Show the text that differs per article")
  .action(async (
    docsDir: string,
    opts: { url: string; apiKey?: string; exitCode?: boolean; verbose?: boolean },
    cmd: Command,
  ) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.RECAP_API_KEY;
    if (!apiKey) {
      console.error("Error: Recap API key required. Set RECAP_API_KEY or use --api-key");
      process.exit(1);
    }
    await runDiff({ docsDir, url: opts.url, apiKey, exitCode: opts.exitCode, verbose: opts.verbose });
  });

// --- rm command (targeted delete) ---
// The additive counterpart to `push --only`: removes remote chapters/articles by
// slug. `sync.json` is read only for its `project_slug`, so the targets need not
// still exist locally (you typically run this after deleting the files).

program
  .command("rm")
  .description("Delete chapters or articles from a Recap project by slug selector")
  .argument("<docsDir>", "Path to the docs folder containing sync.json (for project_slug)")
  .requiredOption(
    "--only <selector...>",
    "Chapter (slug) or article (chapter/article) slugs to delete",
  )
  .option("--url <url>", "Recap base URL", "https://docs.respeak.io")
  .option("--api-key <key>", "Recap API key (or set RECAP_API_KEY)")
  .option("-y, --yes", "Skip the confirmation prompt")
  .action(async (
    docsDir: string,
    opts: { only: string[]; url: string; apiKey?: string; yes?: boolean },
    cmd: Command,
  ) => {
    const apiKey = cmd.optsWithGlobals().apiKey || process.env.RECAP_API_KEY;
    if (!apiKey) {
      console.error("Error: Recap API key required. Set RECAP_API_KEY or use --api-key");
      process.exit(1);
    }

    if (!opts.yes) {
      console.log(`About to DELETE from ${opts.url}:`);
      for (const sel of opts.only) console.log(`  ✗ ${sel}`);
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question("\nProceed? (y/N) ");
      rl.close();
      if (answer.toLowerCase() !== "y") {
        console.log("Aborted.");
        return;
      }
    }

    const spinner = ora("Deleting...").start();
    try {
      const result = await removeDocs({
        docsDir,
        url: opts.url,
        apiKey,
        selectors: opts.only,
        onProgress: (msg) => { spinner.text = msg; },
      });
      spinner.succeed(`Deleted from ${opts.url}`);
      console.log(`  chapters: ${result.chapters.length ? result.chapters.join(", ") : "none"}`);
      console.log(`  articles: ${result.articles.length ? result.articles.join(", ") : "none"}`);
    } catch (err) {
      spinner.fail(err instanceof Error ? err.message : "Delete failed");
      process.exit(1);
    }
  });

// --- skill command ---
// The canonical agent skill for this CLI lives IN this package and is published
// with it, so consuming repos pull one versioned source of truth instead of
// hand-maintaining copies. `recap skill` prints it; `--update`/`--check` keep a
// repo's local skill file in sync with the installed CLI version.

program
  .command("skill")
  .description("Print the canonical agent skill for this CLI (source of truth for repos)")
  .option("--check [path]", `Compare a skill file against canonical; exit 1 on drift (default: ${DEFAULT_SKILL_PATH})`)
  .option("--update [path]", `Write the canonical skill to a file (default: ${DEFAULT_SKILL_PATH})`)
  .action(async (opts: { check?: string | boolean; update?: string | boolean }) => {
    try {
      if (opts.update !== undefined) {
        const target = typeof opts.update === "string" ? opts.update : DEFAULT_SKILL_PATH;
        await updateSkill(target);
        console.log(`Wrote canonical skill to ${target}`);
        return;
      }
      if (opts.check !== undefined) {
        const target = typeof opts.check === "string" ? opts.check : DEFAULT_SKILL_PATH;
        if (await checkSkill(target)) {
          console.log(`In sync: ${target} matches the canonical skill.`);
        } else {
          const arg = typeof opts.check === "string" ? ` ${target}` : "";
          console.log(`DRIFT: ${target} differs from the canonical skill.`);
          console.log(`  Run \`recap skill --update${arg}\` to refresh it.`);
          process.exit(1);
        }
        return;
      }
      await printSkill();
    } catch (err) {
      console.error(err instanceof Error ? err.message : "skill command failed");
      process.exit(1);
    }
  });

// Shared diff runner for `diff` and `push --dry-run`. Informational by default:
// exits 0 even when drift exists (so the Action stays green on docs PRs); only
// errors exit non-zero, or drift when `--exit-code` is set.
async function runDiff(opts: {
  docsDir: string;
  url: string;
  apiKey: string;
  exitCode?: boolean;
  verbose?: boolean;
}): Promise<void> {
  const spinner = ora("Comparing with remote...").start();
  try {
    const { report, warnings } = await diffDocs({
      docsDir: opts.docsDir,
      url: opts.url,
      apiKey: opts.apiKey,
      onProgress: (msg) => { spinner.text = msg; },
    });
    spinner.stop();

    for (const w of warnings) console.log(`  ? ${w}`);
    if (report.info.length > 0) {
      console.log("\nINFO:");
      for (const i of report.info) console.log(`  ${i}`);
    }
    if (report.diffs.length > 0) {
      console.log(`\n${report.diffs.length} DIFFERENCE(S):`);
      for (const d of report.diffs) console.log(`  ✗ ${d}`);
      if (opts.verbose && report.contentDiffs.length > 0) {
        console.log("\nCONTENT DETAIL:");
        for (const cd of report.contentDiffs) {
          console.log(`\n  ${cd.slug} (${cd.lang})  [${cd.file}]`);
          const { local, remote } = firstDiffWindow(cd.local, cd.remote);
          console.log(`    local : …${local}…`);
          console.log(`    remote: …${remote}…`);
        }
      } else if (report.contentDiffs.length > 0 && !opts.verbose) {
        console.log("\n  (re-run with --verbose to see the changed text)");
      }
      console.log("\nLocal and remote are OUT OF SYNC.");
      if (opts.exitCode) process.exit(1);
    } else {
      console.log("\nLocal and remote are IN SYNC.");
    }
  } catch (err) {
    spinner.fail(err instanceof Error ? err.message : "Diff failed");
    process.exit(1);
  }
}

/**
 * Return a small window of each string around the first character where they
 * diverge, so `--verbose` can show *what* changed without dumping whole
 * articles. Both sides are already normalized plain text.
 */
function firstDiffWindow(a: string, b: string, ctx = 50): { local: string; remote: string } {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const start = Math.max(0, i - ctx);
  return {
    local: a.slice(start, i + ctx),
    remote: b.slice(start, i + ctx),
  };
}

program.parse();
