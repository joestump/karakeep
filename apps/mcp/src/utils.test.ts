import { describe, expect, it } from "vitest";

import type { KarakeepAPISchemas } from "@karakeep/sdk";

import { formatBookmarkPage } from "./utils";

const sampleBookmark: KarakeepAPISchemas["Bookmark"] = {
  id: "bookmark_1",
  userId: "user_1",
  createdAt: "2026-01-01T00:00:00Z",
  modifiedAt: "2026-01-01T00:00:00Z",
  title: "Rust async book",
  archived: false,
  favourited: false,
  taggingStatus: "success",
  summarizationStatus: "success",
  embeddingStatus: "success",
  note: null,
  summary: null,
  tags: [],
  content: {
    type: "link",
    url: "https://example.com",
    title: "Sample",
    description: null,
    author: null,
    publisher: null,
    datePublished: null,
    dateModified: null,
    imageUrl: null,
    imageAssetId: null,
    screenshotAssetId: null,
    fullPageArchiveAssetId: null,
    videoAssetId: null,
    favicon: null,
    htmlContent: null,
    crawledAt: null,
    crawlStatus: null,
    contentAssetId: null,
  },
  assets: [],
};

describe("formatBookmarkPage", () => {
  it("renders each bookmark and quotes the next cursor when present", () => {
    const text = formatBookmarkPage(
      [sampleBookmark, { ...sampleBookmark, id: "bookmark_2" }],
      "cur_2",
    );

    expect(text).toContain("Bookmark ID: bookmark_1");
    expect(text).toContain("Bookmark ID: bookmark_2");
    // Two bookmarks separated by a blank line.
    expect(text.split("\n\n").length).toBeGreaterThanOrEqual(2);
    expect(text).toContain("Next cursor: 'cur_2'");
  });

  it("reports no more pages when the cursor is null", () => {
    const text = formatBookmarkPage([sampleBookmark], null);

    expect(text).toContain("Bookmark ID: bookmark_1");
    expect(text).toContain("Next cursor: no more pages");
  });

  it("handles an empty page", () => {
    const text = formatBookmarkPage([], null);

    expect(text).not.toContain("Bookmark ID:");
    expect(text).toContain("Next cursor: no more pages");
  });
});
