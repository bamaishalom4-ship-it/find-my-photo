import { NextResponse } from "next/server";
import { AppError, handleApiError } from "@/lib/errors";
import { getStorageProvider } from "@/providers";
import { LocalStorageProvider } from "@/providers/storage/local";

/**
 * Serves short-lived (<= 10 min) HMAC-signed private files for LocalStorageProvider.
 * Supports HTTP Range requests (206 Partial Content) so interrupted mobile downloads can resume.
 * Rejects any missing, tampered, or expired signature with 403.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") || "";
    const exp = searchParams.get("exp") || "";
    const sig = searchParams.get("sig") || "";
    const fn = searchParams.get("fn");

    if (!key || !exp || !sig) {
      throw new AppError(403, "INVALID_SIGNATURE", "Download link is missing credentials.");
    }

    const valid = LocalStorageProvider.verifySignedDownloadParams({ key, exp, sig });
    if (!valid) {
      throw new AppError(
        403,
        "EXPIRED_OR_INVALID_LINK",
        "This download link is invalid or has expired. Generate a fresh link from your gallery."
      );
    }

    const data = await getStorageProvider().getObject(key);
    if (!data) {
      throw new AppError(404, "FILE_NOT_FOUND", "File not found.");
    }

    const contentType = key.endsWith(".zip")
      ? "application/zip"
      : key.endsWith(".png")
        ? "image/png"
        : "image/jpeg";

    const safeFilename = fn ? fn.replace(/["\r\n]/g, "") : undefined;
    const totalLength = data.byteLength;
    const rangeHeader = request.headers.get("range");

    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${totalLength}` },
        });
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), totalLength - 1) : totalLength - 1;
      if (start >= totalLength || start > end) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${totalLength}` },
        });
      }
      const chunk = data.subarray(start, end + 1);
      return new NextResponse(new Uint8Array(chunk), {
        status: 206,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(chunk.byteLength),
          "Content-Range": `bytes ${start}-${end}/${totalLength}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
          ...(safeFilename
            ? { "Content-Disposition": `attachment; filename="${safeFilename}"` }
            : {}),
        },
      });
    }

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(totalLength),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        ...(safeFilename
          ? { "Content-Disposition": `attachment; filename="${safeFilename}"` }
          : {}),
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/storage/signed");
  }
}
