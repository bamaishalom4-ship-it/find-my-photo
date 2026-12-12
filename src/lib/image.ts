import sharp from "sharp";
import { MAX_UPLOAD_BYTES } from "@/config/app";
import { sha256Hex } from "./crypto";
import { AppError } from "./errors";

export type AllowedImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/heic";

/**
 * Inspects file magic bytes to validate image type.
 * Explicitly rejects SVG, HTML, scripts, executables (ELF/PE/Mach-O), and unknown files.
 */
export function detectAllowedImageMagic(buffer: Buffer): AllowedImageMime | null {
  if (buffer.length < 12) return null;

  // Reject XML / SVG / HTML text payloads upfront
  const headText = buffer.subarray(0, 256).toString("utf8").trimStart().toLowerCase();
  if (
    headText.startsWith("<svg") ||
    headText.startsWith("<?xml") ||
    headText.startsWith("<!doctype") ||
    headText.startsWith("<html") ||
    headText.startsWith("<script")
  ) {
    return null;
  }

  // Reject common executable magic headers: PE ("MZ"), ELF (0x7f ELF), Mach-O, Shebang ("#!")
  if (
    (buffer[0] === 0x4d && buffer[1] === 0x5a) ||
    (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) ||
    (buffer[0] === 0x23 && buffer[1] === 0x21)
  ) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  // HEIC/HEIF ISO BMFF: ....ftyp(heic|heix|hevc|hevx|mif1|msf1)
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
      return "image/heic";
    }
  }

  return null;
}

export interface ProcessedPhotoVariants {
  originalBuffer: Buffer;
  previewBuffer: Buffer;
  thumbBuffer: Buffer;
  width: number;
  height: number;
  checksum: string;
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildWatermarkOverlaySvg(width: number, height: number, label: string): Buffer {
  const safeLabel = escapeXml(label.toUpperCase());
  const fontSize = Math.max(18, Math.round(Math.min(width, height) * 0.045));
  const stepX = Math.max(220, fontSize * 11);
  const stepY = Math.max(140, fontSize * 6);

  let texts = "";
  for (let y = -height; y < height * 2; y += stepY) {
    for (let x = -width; x < width * 2; x += stepX) {
      texts += `<text x="${x}" y="${y}" font-family="sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="3" fill="rgba(255,255,255,0.42)" stroke="rgba(0,0,0,0.22)" stroke-width="1">${safeLabel}</text>`;
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <g transform="rotate(-24 ${width / 2} ${height / 2})">${texts}</g>
  </svg>`;
  return Buffer.from(svg, "utf8");
}

/**
 * Validates magic bytes & size, re-encodes to neutralize embedded payloads,
 * strips EXIF/GPS metadata on all guest-facing previews & thumbnails,
 * and burns a server-side tiled watermark onto the guest preview.
 */
export async function processUploadedPhoto(
  inputBuffer: Buffer,
  watermarkLabel: string
): Promise<ProcessedPhotoVariants> {
  if (inputBuffer.byteLength === 0 || inputBuffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new AppError(
      400,
      "INVALID_FILE_SIZE",
      "Photo size must be between 1 byte and 25 MB."
    );
  }

  const mime = detectAllowedImageMagic(inputBuffer);
  if (!mime) {
    throw new AppError(
      400,
      "UNSUPPORTED_FILE_TYPE",
      "Only valid JPEG, PNG, WebP, or HEIC images are supported."
    );
  }

  const checksum = sha256Hex(inputBuffer);

  // Re-encode original cleanly (keeping EXIF only on the private photographer original)
  const baseImage = sharp(inputBuffer, { failOn: "error" });
  const meta = await baseImage.metadata();
  if (!meta.width || !meta.height) {
    throw new AppError(400, "INVALID_IMAGE", "Unable to read image dimensions.");
  }

  const originalBuffer = await sharp(inputBuffer)
    .keepMetadata()
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();

  // Guest-facing preview: downscaled, EXIF/GPS stripped (default sharp behaviour), watermark burned in
  const previewResized = await sharp(inputBuffer)
    .rotate()
    .resize({ width: 1080, height: 1080, fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });

  const watermarkSvg = buildWatermarkOverlaySvg(
    previewResized.info.width,
    previewResized.info.height,
    `${watermarkLabel} · PREVIEW`
  );

  const previewBuffer = await sharp(previewResized.data)
    .composite([{ input: watermarkSvg, gravity: "center" }])
    .jpeg({ quality: 76, progressive: true })
    .toBuffer();

  // Guest-facing thumbnail: small low-bandwidth preview, EXIF/GPS stripped, watermark burned in
  const thumbResized = await sharp(inputBuffer)
    .rotate()
    .resize({ width: 360, height: 450, fit: "cover" })
    .toBuffer({ resolveWithObject: true });

  const thumbWatermark = buildWatermarkOverlaySvg(
    thumbResized.info.width,
    thumbResized.info.height,
    "PREVIEW"
  );

  const thumbBuffer = await sharp(thumbResized.data)
    .composite([{ input: thumbWatermark, gravity: "center" }])
    .jpeg({ quality: 68, progressive: true })
    .toBuffer();

  return {
    originalBuffer,
    previewBuffer,
    thumbBuffer,
    width: meta.width,
    height: meta.height,
    checksum,
  };
}
