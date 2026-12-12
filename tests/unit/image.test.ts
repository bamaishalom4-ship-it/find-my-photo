import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { detectAllowedImageMagic, processUploadedPhoto } from "@/lib/image";

describe("image validation and processing pipeline", () => {
  it("rejects SVG, HTML, and executable payloads by magic bytes", () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const peExe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]);
    const elfBin = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00]);

    expect(detectAllowedImageMagic(svg)).toBeNull();
    expect(detectAllowedImageMagic(peExe)).toBeNull();
    expect(detectAllowedImageMagic(elfBin)).toBeNull();
  });

  it("re-encodes images, strips EXIF from guest previews, and keeps originals distinct", async () => {
    const rawWithExif = await sharp({
      create: {
        width: 800,
        height: 1000,
        channels: 3,
        background: { r: 210, g: 160, b: 120 },
      },
    })
      .withExif({
        IFD0: {
          Artist: "Private Camera GPS Test",
          ImageDescription: "Sensitive EXIF",
        },
      })
      .jpeg({ quality: 90 })
      .toBuffer();

    const originalMeta = await sharp(rawWithExif).metadata();
    expect(originalMeta.exif).toBeDefined();

    const processed = await processUploadedPhoto(rawWithExif, "Lumen Studio");
    expect(processed.width).toBe(800);
    expect(processed.height).toBe(1000);
    expect(processed.checksum).toHaveLength(64);

    // Guest preview and thumbnail MUST have EXIF stripped
    const previewMeta = await sharp(processed.previewBuffer).metadata();
    const thumbMeta = await sharp(processed.thumbBuffer).metadata();
    expect(previewMeta.exif).toBeUndefined();
    expect(thumbMeta.exif).toBeUndefined();

    // Watermarked preview bytes must differ from original
    expect(Buffer.compare(processed.originalBuffer, processed.previewBuffer)).not.toBe(0);
  });

  it("rejects SVG upload even if passed directly to processUploadedPhoto", async () => {
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    await expect(processUploadedPhoto(svg, "Test Studio")).rejects.toThrow(
      /Only valid JPEG, PNG, WebP, or HEIC/
    );
  });
});
