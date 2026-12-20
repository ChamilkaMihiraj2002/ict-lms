
import { getSafeWebUrl } from "@/lib/safe-url";

export function extractGoogleDriveFileId(
  url: string,
): string | null {
  if (!url) return null;

  const cleanUrl = url.trim();

  const validId = /^[a-zA-Z0-9_-]{10,200}$/;

  // Preserve support for existing raw file IDs.
  if (/^[a-zA-Z0-9_-]{25,200}$/.test(cleanUrl)) {
    return cleanUrl;
  }

  const safeUrl = getSafeWebUrl(cleanUrl);

  if (!safeUrl) return null;

  const parsed = new URL(safeUrl);

  if (parsed.hostname !== "drive.google.com") {
    return null;
  }

  const fileMatch = parsed.pathname.match(
    /^\/file\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/,
  );

  const fileId =
    fileMatch?.[1] ||
    parsed.searchParams.get("id");

  return fileId && validId.test(fileId)
    ? fileId
    : null;
}

export function getGoogleDriveEmbedUrl(
  url: string,
): string {
  const fileId = extractGoogleDriveFileId(url);

  return fileId
    ? `https://drive.google.com/file/d/${fileId}/preview`
    : "about:blank";
}

export function getGoogleDriveDownloadUrl(
  url: string,
): string | undefined {
  const fileId = extractGoogleDriveFileId(url);

  return fileId
    ? `https://drive.google.com/uc?export=download&id=${fileId}`
    : undefined;
}
