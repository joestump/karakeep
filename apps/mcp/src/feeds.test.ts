import type { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockClient, mockTool } = vi.hoisted(() => ({
  mockClient: {
    GET: vi.fn(),
    POST: vi.fn(),
    PUT: vi.fn(),
    PATCH: vi.fn(),
    DELETE: vi.fn(),
  },
  mockTool: vi.fn(),
}));

vi.mock("./shared", () => ({
  karakeepClient: mockClient,
  mcpServer: { tool: mockTool },
}));

import {
  createFeedHandler,
  deleteFeedHandler,
  fetchFeedHandler,
  getFeedHandler,
  listFeedsHandler,
  updateFeedHandler,
} from "./feeds";

const textOf = (result: CallToolResult): string => {
  const first = result.content[0];
  if (!first || first.type !== "text") {
    throw new Error(`expected text content, got ${JSON.stringify(first)}`);
  }
  return first.text;
};

const sampleFeed = {
  id: "feed_1",
  name: "Hacker News",
  url: "https://hnrss.org/frontpage",
  enabled: true,
  importTags: false,
  lastFetchedStatus: "success" as const,
  lastFetchedAt: "2026-01-01T00:00:00Z",
  lastSuccessfulFetchAt: "2026-01-01T00:00:00Z",
};

beforeEach(() => {
  mockClient.GET.mockReset();
  mockClient.POST.mockReset();
  mockClient.PUT.mockReset();
  mockClient.PATCH.mockReset();
  mockClient.DELETE.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("list-feeds", () => {
  it("renders every feed", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: { feeds: [sampleFeed] },
      error: undefined,
    });

    const result = await listFeedsHandler();

    expect(mockClient.GET).toHaveBeenCalledWith("/feeds", { params: {} });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Feed ID: feed_1");
    expect(text).toContain("URL: https://hnrss.org/frontpage");
  });

  it("returns a friendly message when there are no feeds", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: { feeds: [] },
      error: undefined,
    });

    const result = await listFeedsHandler();

    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("No RSS feeds are configured.");
  });

  it("surfaces API errors", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: undefined,
      error: { code: "SERVER_ERROR", message: "boom" },
    });

    const result = await listFeedsHandler();

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("SERVER_ERROR");
  });
});

describe("create-feed", () => {
  it("creates a feed and reports its id", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: sampleFeed,
      error: undefined,
    });

    const result = await createFeedHandler({
      name: "Hacker News",
      url: "https://hnrss.org/frontpage",
      enabled: true,
      importTags: true,
    });

    expect(mockClient.POST).toHaveBeenCalledWith("/feeds", {
      body: {
        name: "Hacker News",
        url: "https://hnrss.org/frontpage",
        enabled: true,
        importTags: true,
      },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("created with id feed_1");
  });

  it("surfaces API errors", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: undefined,
      error: { code: "BAD_REQUEST", message: "max feeds reached" },
    });

    const result = await createFeedHandler({
      name: "x",
      url: "https://example.com/feed",
      enabled: true,
    });

    expect(result.isError).toBe(true);
  });
});

describe("get-feed", () => {
  it("returns formatted feed details", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: sampleFeed,
      error: undefined,
    });

    const result = await getFeedHandler({ feedId: "feed_1" });

    expect(mockClient.GET).toHaveBeenCalledWith("/feeds/{feedId}", {
      params: { path: { feedId: "feed_1" } },
    });
    expect(textOf(result)).toContain("Feed ID: feed_1");
  });

  it("returns an MCP error when the feed is not found", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "Feed not found" },
    });

    const result = await getFeedHandler({ feedId: "missing" });

    expect(result.isError).toBe(true);
  });
});

describe("update-feed", () => {
  it("sends only the provided fields", async () => {
    mockClient.PATCH.mockResolvedValueOnce({
      data: { ...sampleFeed, enabled: false },
      error: undefined,
    });

    const result = await updateFeedHandler({
      feedId: "feed_1",
      enabled: false,
    });

    expect(mockClient.PATCH).toHaveBeenCalledWith("/feeds/{feedId}", {
      params: { path: { feedId: "feed_1" } },
      body: { enabled: false },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("Feed feed_1 updated.");
  });

  it("rejects calls with no updatable fields", async () => {
    const result = await updateFeedHandler({ feedId: "feed_1" });

    expect(mockClient.PATCH).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/requires at least one field/i);
  });

  it("returns an MCP error when the feed is not found", async () => {
    mockClient.PATCH.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "Feed not found" },
    });

    const result = await updateFeedHandler({ feedId: "missing", name: "x" });

    expect(result.isError).toBe(true);
  });
});

describe("delete-feed", () => {
  it("fetches the feed, deletes it, and reports name + id", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: sampleFeed,
      error: undefined,
    });
    mockClient.DELETE.mockResolvedValueOnce({
      data: undefined,
      error: undefined,
    });

    const result = await deleteFeedHandler({ feedId: "feed_1" });

    expect(mockClient.GET).toHaveBeenCalledWith("/feeds/{feedId}", {
      params: { path: { feedId: "feed_1" } },
    });
    expect(mockClient.DELETE).toHaveBeenCalledWith("/feeds/{feedId}", {
      params: { path: { feedId: "feed_1" } },
    });
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Hacker News");
    expect(text).toContain("feed_1");
  });

  it("does not call DELETE when the feed is not found", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "Feed not found" },
    });

    const result = await deleteFeedHandler({ feedId: "missing" });

    expect(mockClient.DELETE).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it("returns an MCP error when DELETE itself fails", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: sampleFeed,
      error: undefined,
    });
    mockClient.DELETE.mockResolvedValueOnce({
      data: undefined,
      error: { code: "INTERNAL", message: "boom" },
    });

    const result = await deleteFeedHandler({ feedId: "feed_1" });

    expect(result.isError).toBe(true);
  });
});

describe("fetch-feed", () => {
  it("enqueues a fetch", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: undefined,
      error: undefined,
    });

    const result = await fetchFeedHandler({ feedId: "feed_1" });

    expect(mockClient.POST).toHaveBeenCalledWith("/feeds/{feedId}/fetch", {
      params: { path: { feedId: "feed_1" } },
    });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("Fetch enqueued for feed feed_1");
  });

  it("surfaces API errors", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "Feed not found" },
    });

    const result = await fetchFeedHandler({ feedId: "missing" });

    expect(result.isError).toBe(true);
  });
});
