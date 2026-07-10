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
  attachBookmarkAssetHandler,
  detachBookmarkAssetHandler,
  getAssetHandler,
  replaceBookmarkAssetHandler,
  uploadAssetHandler,
} from "./assets";

const textOf = (result: CallToolResult): string => {
  const first = result.content[0];
  if (!first || first.type !== "text") {
    throw new Error(`expected text content, got ${JSON.stringify(first)}`);
  }
  return first.text;
};

beforeEach(() => {
  mockClient.GET.mockReset();
  mockClient.POST.mockReset();
  mockClient.PUT.mockReset();
  mockClient.DELETE.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("upload-asset", () => {
  it("returns a curl recipe using env vars, without a network call or literal secrets", async () => {
    const result = await uploadAssetHandler({ filePath: "/tmp/photo.png" });

    expect(mockClient.POST).not.toHaveBeenCalled();
    const text = textOf(result);
    expect(text).toContain(`curl -X POST "$KARAKEEP_API_ADDR/api/v1/assets"`);
    expect(text).toContain(`Authorization: Bearer $KARAKEEP_API_KEY`);
    expect(text).toContain("-F 'file=@/tmp/photo.png'");
    expect(text).toContain("assetId");
  });

  it("uses a placeholder path when none is given", async () => {
    const result = await uploadAssetHandler({});

    expect(textOf(result)).toContain("-F 'file=@/path/to/your/file'");
  });
});

describe("get-asset", () => {
  it("returns the URL and header metadata, cancelling the body stream", async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    mockClient.GET.mockResolvedValueOnce({
      data: { cancel },
      error: undefined,
      response: {
        ok: true,
        status: 200,
        headers: new Headers({
          "content-type": "application/pdf",
          "content-length": "482",
        }),
      },
    });

    const result = await getAssetHandler({ assetId: "asset_1" });

    expect(mockClient.GET).toHaveBeenCalledWith("/assets/{assetId}", {
      params: { path: { assetId: "asset_1" } },
      parseAs: "stream",
    });
    expect(cancel).toHaveBeenCalled();
    const text = textOf(result);
    expect(text).toContain("URL: $KARAKEEP_API_ADDR/api/v1/assets/asset_1");
    expect(text).toContain("Content type: application/pdf");
    expect(text).toContain("Size: 482 bytes");
    expect(text).toContain(`curl "$KARAKEEP_API_ADDR/api/v1/assets/asset_1"`);
    expect(text).toContain(`Authorization: Bearer $KARAKEEP_API_KEY`);
  });

  it("reports unknown metadata when headers are absent", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: null,
      error: undefined,
      response: { ok: true, status: 200, headers: new Headers() },
    });

    const result = await getAssetHandler({ assetId: "asset_2" });

    const text = textOf(result);
    expect(text).toContain("Content type: unknown");
    expect(text).toContain("Size: unknown");
  });

  it("returns an MCP error on a non-ok response", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: null,
      error: undefined,
      response: { ok: false, status: 404, headers: new Headers() },
    });

    const result = await getAssetHandler({ assetId: "missing" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("HTTP 404");
  });
});

describe("attach-bookmark-asset", () => {
  it("attaches an uploaded asset with the id in the body", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: { id: "asset_1", assetType: "userUploaded", fileName: "photo.jpg" },
      error: undefined,
    });

    const result = await attachBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "asset_1",
      assetType: "userUploaded",
    });

    expect(mockClient.POST).toHaveBeenCalledWith(
      "/bookmarks/{bookmarkId}/assets",
      {
        params: { path: { bookmarkId: "bm_1" } },
        body: { id: "asset_1", assetType: "userUploaded" },
      },
    );
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Attached asset asset_1");
    expect(text).toContain("photo.jpg");
  });

  it("defaults assetType to userUploaded", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: { id: "asset_1", assetType: "userUploaded", fileName: null },
      error: undefined,
    });

    await attachBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "asset_1",
    });

    expect(mockClient.POST).toHaveBeenCalledWith(
      "/bookmarks/{bookmarkId}/assets",
      {
        params: { path: { bookmarkId: "bm_1" } },
        body: { id: "asset_1", assetType: "userUploaded" },
      },
    );
  });

  it("surfaces API errors", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "Bookmark not found" },
    });

    const result = await attachBookmarkAssetHandler({
      bookmarkId: "missing",
      assetId: "asset_1",
    });

    expect(result.isError).toBe(true);
  });
});

describe("replace-bookmark-asset", () => {
  it("puts the new asset id in the body and the old one in the path", async () => {
    mockClient.PUT.mockResolvedValueOnce({ data: undefined, error: undefined });

    const result = await replaceBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "old_1",
      newAssetId: "new_1",
    });

    expect(mockClient.PUT).toHaveBeenCalledWith(
      "/bookmarks/{bookmarkId}/assets/{assetId}",
      {
        params: { path: { bookmarkId: "bm_1", assetId: "old_1" } },
        body: { assetId: "new_1" },
      },
    );
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("old_1");
    expect(text).toContain("new_1");
  });

  it("surfaces API errors (checks res.error, not res.data)", async () => {
    mockClient.PUT.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "gone" },
    });

    const result = await replaceBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "old_1",
      newAssetId: "new_1",
    });

    expect(result.isError).toBe(true);
  });
});

describe("detach-bookmark-asset", () => {
  it("deletes the asset association by path", async () => {
    mockClient.DELETE.mockResolvedValueOnce({
      data: undefined,
      error: undefined,
    });

    const result = await detachBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "asset_1",
    });

    expect(mockClient.DELETE).toHaveBeenCalledWith(
      "/bookmarks/{bookmarkId}/assets/{assetId}",
      { params: { path: { bookmarkId: "bm_1", assetId: "asset_1" } } },
    );
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain("Detached asset asset_1");
  });

  it("surfaces API errors", async () => {
    mockClient.DELETE.mockResolvedValueOnce({
      data: undefined,
      error: { code: "NOT_FOUND", message: "gone" },
    });

    const result = await detachBookmarkAssetHandler({
      bookmarkId: "bm_1",
      assetId: "asset_1",
    });

    expect(result.isError).toBe(true);
  });
});
