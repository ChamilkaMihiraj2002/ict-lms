import { describe, it, expect } from "vitest";
import { getSafeWebUrl } from "../../src/lib/safe-url";
import {
  extractGoogleDriveFileId,
  getGoogleDriveEmbedUrl,
  getGoogleDriveDownloadUrl,
} from "../../src/lib/drive";

describe("Safe web URL validation - T3.4", () => {
  it.each([
    "https://example.com/",
    "http://example.com/",
    "https://example.com/path?q=1",
  ])("accepts valid web URL: %s", (url) => {
    expect(getSafeWebUrl(url)).toBe(url);
  });

  it("trims and normalizes URLs", () => {
    expect(getSafeWebUrl("  https://example.com  "))
      .toBe("https://example.com/");
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "file:///test.txt",
    "ftp://example.com",
    "vbscript:test",
    "https://user@example.com",
    "https://user:password@example.com",
    "https://:password@example.com",
    "not-a-url",
    "/relative/path",
    "",
    "   ",
    null,
    undefined,
    123,
    {},
    [],
    "https://example.com/" + "a".repeat(2048),
  ])("rejects unsafe or invalid URL: %s", (url) => {
    expect(getSafeWebUrl(url)).toBeUndefined();
  });
});

describe("Google Drive URL validation - T3.4", () => {
  const id = "1234567890abcdefghijklmno";

  it("accepts an existing raw file ID", () => {
    expect(extractGoogleDriveFileId(id)).toBe(id);
  });

  it("trims raw file IDs", () => {
    expect(extractGoogleDriveFileId(` ${id} `)).toBe(id);
  });

  it("extracts an ID from a Drive file URL", () => {
    expect(
      extractGoogleDriveFileId(
        `https://drive.google.com/file/d/${id}/view`,
      ),
    ).toBe(id);
  });

  it("extracts an ID from a query parameter", () => {
    expect(
      extractGoogleDriveFileId(
        `https://drive.google.com/open?id=${id}`,
      ),
    ).toBe(id);
  });

  it.each([
    "",
    "not-a-url",
    "javascript:alert(1)",
    "https://example.com/file/d/1234567890/view",
    "https://drive.google.com.example.com/file/d/1234567890",
    "https://drive.google.com@evil.example/file/d/1234567890",
    "https://drive.google.com/file/d/short/view",
    "https://drive.google.com/open",
    "https://drive.google.com/open?id=invalid!",
    "https://drive.google.com/open?id=" + "a".repeat(201),
  ])("rejects invalid Drive input: %s", (url) => {
    expect(extractGoogleDriveFileId(url)).toBeNull();
  });

  it("generates a canonical preview URL", () => {
    expect(getGoogleDriveEmbedUrl(id)).toBe(
      `https://drive.google.com/file/d/${id}/preview`,
    );
  });

  it("returns a safe fallback for invalid preview URLs", () => {
    expect(getGoogleDriveEmbedUrl("invalid"))
      .toBe("about:blank");
  });

  it("generates a canonical download URL", () => {
    expect(getGoogleDriveDownloadUrl(id)).toBe(
      `https://drive.google.com/uc?export=download&id=${id}`,
    );
  });

  it("rejects invalid download URLs", () => {
    expect(getGoogleDriveDownloadUrl("invalid"))
      .toBeUndefined();
  });
});