import sharp from "sharp";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const execFileAsync = promisify(execFile);

const MAX_EDGE = 1280;
const JPEG_QUALITY = 85;
const HEIC_PATTERN = /\.(heic|heif)$/i;

// sharp's prebuilt binary decodes .avif under the heif codec but not .heic —
// HEIC/HEVC decoding is patent-encumbered and excluded from the default build.
// macOS ships `sips`, which handles HEIC natively, so convert with it first.
async function convertHeicToJpeg(filePath) {
  const dir = await mkdtemp(path.join(tmpdir(), "slip-ledger-"));
  const outPath = path.join(dir, "converted.jpg");
  try {
    await execFileAsync("sips", ["-s", "format", "jpeg", filePath, "--out", outPath]);
    return outPath;
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw new Error(
      `HEIC conversion failed (requires macOS 'sips'): ${err.message}`,
    );
  }
}

/**
 * Downscale and JPEG-compress an image for the Messages API.
 * Returns a Buffer. Handles HEIC by converting via `sips` first.
 */
export async function preprocessImage(filePath) {
  const isHeic = HEIC_PATTERN.test(filePath);
  let sourcePath = filePath;
  let tempDir = null;

  if (isHeic) {
    sourcePath = await convertHeicToJpeg(filePath);
    tempDir = path.dirname(sourcePath);
  }

  try {
    return await sharp(sourcePath)
      .rotate() // apply EXIF orientation before resizing
      .resize({
        width: MAX_EDGE,
        height: MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
  } finally {
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
}
