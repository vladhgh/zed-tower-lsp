#!/usr/bin/env node
import { Command } from "commander";
import { readdir, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { hashFile, loadManifest, saveManifest } from "./manifest.js";
import { preprocessImage } from "./resize.js";
import { extractSlip } from "./extract.js";
import { writeSlipsCsv, writeFailuresCsv } from "./csv.js";

const MODEL_ALIASES = {
  haiku: "claude-haiku-4-5-20251001",
  sonnet: "claude-sonnet-5",
};

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".heic", ".heif"]);

const program = new Command();
program
  .requiredOption("--input <dir>", "Folder of payment slip images")
  .option("--output <path>", "Output CSV path", "./output/slips.csv")
  .option(
    "--model <name>",
    "Model to use: 'haiku', 'sonnet', or a full model ID",
    "haiku",
  )
  .option("--concurrency <n>", "Images to process in parallel", "4")
  .option("--force", "Reprocess even if already in the manifest", false);

program.parse();
const opts = program.opts();

if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
  console.warn(
    "Warning: ANTHROPIC_API_KEY is not set. Relying on any other configured " +
      "Anthropic credentials (ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile).",
  );
}

const modelId = MODEL_ALIASES[opts.model] || opts.model;
const concurrency = Math.max(1, parseInt(opts.concurrency, 10) || 4);

async function listImageFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter(
      (e) => e.isFile() && IMAGE_EXTENSIONS.has(path.extname(e.name).toLowerCase()),
    )
    .map((e) => path.join(dir, e.name))
    .sort();
}

async function runPool(items, worker, limit) {
  let index = 0;
  async function next() {
    while (index < items.length) {
      const current = index++;
      await worker(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, next));
}

async function main() {
  const files = await listImageFiles(opts.input);
  if (files.length === 0) {
    console.log(`No image files found in ${opts.input}`);
    return;
  }

  const manifest = await loadManifest();
  const failures = [];
  const failedFilenames = new Set();
  const fileHashes = new Map();

  const toProcess = [];
  for (const filePath of files) {
    const hash = await hashFile(filePath);
    fileHashes.set(filePath, hash);
    if (!opts.force && manifest[hash]) continue;
    toProcess.push(filePath);
  }

  console.log(
    `${files.length} image(s) found, ${toProcess.length} to process ` +
      `(${files.length - toProcess.length} already cached)`,
  );

  let apiCalls = 0;
  const rawDir = path.join(path.dirname(opts.output), "raw");

  await runPool(
    toProcess,
    async (filePath) => {
      const hash = fileHashes.get(filePath);
      const filename = path.basename(filePath);
      try {
        const imageBuffer = await preprocessImage(filePath);
        const extracted = await extractSlip(imageBuffer, { model: modelId });
        apiCalls++;

        if (
          typeof extracted.amount !== "number" ||
          !Number.isFinite(extracted.amount) ||
          extracted.amount <= 0
        ) {
          throw new Error(
            `Unreadable or non-positive amount: ${JSON.stringify(extracted.amount)}`,
          );
        }

        manifest[hash] = extracted;

        await mkdir(rawDir, { recursive: true });
        await writeFile(
          path.join(rawDir, `${path.basename(filename, path.extname(filename))}.json`),
          JSON.stringify(extracted, null, 2),
        );
      } catch (err) {
        failures.push({ filename, error: err.message });
        failedFilenames.add(filename);
      }
    },
    concurrency,
  );

  await saveManifest(manifest);

  const rows = [];
  for (const filePath of files) {
    const filename = path.basename(filePath);
    if (failedFilenames.has(filename)) continue;

    const hash = fileHashes.get(filePath);
    const cached = manifest[hash];
    if (!cached) {
      failures.push({ filename, error: "No extraction result available" });
      continue;
    }
    rows.push({ ...cached, sourceFile: filename });
  }

  await writeSlipsCsv(opts.output, rows);
  const failuresPath = path.join(path.dirname(opts.output), "failures.csv");
  await writeFailuresCsv(failuresPath, failures);

  const totalAmount = rows.reduce(
    (sum, row) => sum + (typeof row.amount === "number" ? row.amount : 0),
    0,
  );

  console.log("");
  console.log("Summary:");
  console.log(`  Processed:    ${rows.length}`);
  console.log(`  Failed:       ${failures.length}`);
  console.log(`  API calls:    ${apiCalls}`);
  console.log(`  Total amount: ${totalAmount.toFixed(2)}`);
  console.log(`  CSV:          ${opts.output}`);
  if (failures.length > 0) console.log(`  Failures:     ${failuresPath}`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exitCode = 1;
});
