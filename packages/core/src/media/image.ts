// Checks and cleans an uploaded image (spec 15.4): judged by its bytes, never its name or
// declared type, then re-encoded so nothing hidden in the file (scripts, GPS metadata)
// survives.
import { createHash } from "node:crypto";
import sharp from "sharp";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

/** Smallest accepted side: menu photos need detail; logos are often small. */
export const MIN_SIDE = { photo: 200, logo: 64 } as const;
const MAX_SIDE = 6000;
const OUTPUT_SIDE = 1600;

export type CleanImage = { bytes: Buffer; width: number; height: number; checksum: string };
export type ImageCheck = { ok: true; image: CleanImage } | { ok: false; reason: string };

/** The real format from the file's first bytes; null for anything else (SVG, HTML, PDF, ...). */
export function sniffImageType(bytes: Buffer): UploadType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp";
  }
  return null;
}

export async function checkAndCleanImage(bytes: Buffer, minSide: number = MIN_SIDE.photo): Promise<ImageCheck> {
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, reason: "The photo is larger than 5 MB." };
  if (!sniffImageType(bytes)) return { ok: false, reason: "Use a JPEG, PNG or WebP photo." };

  let width: number | undefined;
  let height: number | undefined;
  try {
    // limitInputPixels stops "decompression bombs": tiny files that expand to huge images.
    ({ width, height } = await sharp(bytes, { limitInputPixels: MAX_SIDE * MAX_SIDE, failOn: "error" }).metadata());
  } catch {
    return { ok: false, reason: "This photo couldn't be read. Try saving it again as JPEG or PNG." };
  }
  if (!width || !height) return { ok: false, reason: "This photo couldn't be read. Try saving it again as JPEG or PNG." };
  if (width > MAX_SIDE || height > MAX_SIDE) return { ok: false, reason: `Use a photo at most ${MAX_SIDE} pixels on each side.` };
  if (width < minSide || height < minSide) return { ok: false, reason: `Use a photo at least ${minSide} × ${minSide} pixels.` };

  try {
    // rotate() applies the camera's orientation; re-encoding drops all metadata by default.
    const { data, info } = await sharp(bytes, { limitInputPixels: MAX_SIDE * MAX_SIDE, failOn: "error" })
      .rotate()
      .resize({ width: OUTPUT_SIDE, height: OUTPUT_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      image: { bytes: data, width: info.width, height: info.height, checksum: createHash("sha256").update(data).digest("hex") },
    };
  } catch {
    return { ok: false, reason: "This photo couldn't be read. Try saving it again as JPEG or PNG." };
  }
}
