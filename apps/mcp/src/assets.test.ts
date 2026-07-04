import type { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockClient, mockTool, mockReadFileSync } = vi.hoisted(() => ({
  mockClient: {
    GET: vi.fn(),
    POST: vi.fn(),
    PUT: vi.fn(),
    PATCH: vi.fn(),
    DELETE: vi.fn(),
  },
  mockTool: vi.fn(),
  mockReadFileSync: vi.fn(),
}));

vi.mock("./shared", () => ({
  karakeepClient: mockClient,
  mcpServer: { tool: mockTool },
}));

vi.mock("node:fs", () => ({
  default: { readFileSync: mockReadFileSync },
}));

import { getAssetHandler, uploadAssetHandler } from "./assets";

const textOf = (result: CallToolResult): string => {
  const first = result.content[0];
  if (!first || first.type !== "text") {
    throw new Error(`expected text content, got ${JSON.stringify(first)}`);
  }
  return first.text;
};

const uploaded = {
  assetId: "asset_1",
  contentType: "image/png",
  size: 123,
  fileName: "a.png",
};

beforeEach(() => {
  mockClient.GET.mockReset();
  mockClient.POST.mockReset();
  mockReadFileSync.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("upload-asset", () => {
  it("uploads base64 data as multipart, unsetting the JSON content-type", async () => {
    mockClient.POST.mockResolvedValueOnce({ data: uploaded, error: undefined });

    const result = await uploadAssetHandler({
      data: Buffer.from("hello").toString("base64"),
      fileName: "a.png",
      contentType: "image/png",
    });

    const call = mockClient.POST.mock.calls[0];
    expect(call[0]).toBe("/assets");
    expect(call[1].body).toBeInstanceOf(FormData);
    expect(call[1].headers).toEqual({ "Content-Type": null });
    expect(typeof call[1].bodySerializer).toBe("function");
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain("Asset ID: asset_1");
    expect(text).toContain("Content type: image/png");
    expect(text).toContain("Size: 123 bytes");
  });

  it("reads from filePath and uses its basename", async () => {
    mockReadFileSync.mockReturnValueOnce(Buffer.from([1, 2, 3]));
    mockClient.POST.mockResolvedValueOnce({ data: uploaded, error: undefined });

    const result = await uploadAssetHandler({ filePath: "/tmp/photo.png" });

    expect(mockReadFileSync).toHaveBeenCalledWith("/tmp/photo.png");
    expect(mockClient.POST).toHaveBeenCalledTimes(1);
    expect(result.isError).toBeFalsy();
  });

  it("rejects when neither filePath nor data is given", async () => {
    const result = await uploadAssetHandler({});
    expect(mockClient.POST).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/exactly one of filePath or data/i);
  });

  it("rejects when both filePath and data are given", async () => {
    const result = await uploadAssetHandler({
      filePath: "/tmp/x.png",
      data: "abc",
    });
    expect(mockClient.POST).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  it("rejects base64 data without a fileName", async () => {
    const result = await uploadAssetHandler({ data: "abc" });
    expect(mockClient.POST).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/requires fileName/i);
  });

  it("surfaces API errors", async () => {
    mockClient.POST.mockResolvedValueOnce({
      data: undefined,
      error: { code: "SERVER_ERROR", message: "boom" },
    });

    const result = await uploadAssetHandler({
      data: "aGk=",
      fileName: "a.png",
    });

    expect(result.isError).toBe(true);
  });
});

describe("get-asset", () => {
  const arrayBufferOf = (bytes: number[]): ArrayBuffer =>
    new Uint8Array(bytes).buffer;

  it("returns an image block for image content", async () => {
    const bytes = [1, 2, 3, 4];
    mockClient.GET.mockResolvedValueOnce({
      data: arrayBufferOf(bytes),
      error: undefined,
      response: {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "image/png" }),
      },
    });

    const result = await getAssetHandler({ assetId: "asset_1" });

    expect(mockClient.GET).toHaveBeenCalledWith("/assets/{assetId}", {
      params: { path: { assetId: "asset_1" } },
      parseAs: "arrayBuffer",
    });
    const block = result.content[0];
    expect(block.type).toBe("image");
    if (block.type === "image") {
      expect(block.mimeType).toBe("image/png");
      expect(block.data).toBe(
        Buffer.from(Uint8Array.from(bytes)).toString("base64"),
      );
    }
  });

  it("returns metadata + embedded resource for non-image content", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: arrayBufferOf([9, 8, 7]),
      error: undefined,
      response: {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/pdf" }),
      },
    });

    const result = await getAssetHandler({ assetId: "asset_2" });

    expect(textOf(result)).toContain("Content type: application/pdf");
    const second = result.content[1];
    expect(second.type).toBe("resource");
    if (second.type === "resource" && "blob" in second.resource) {
      expect(second.resource.mimeType).toBe("application/pdf");
      expect(typeof second.resource.blob).toBe("string");
    }
  });

  it("returns an MCP error on a non-ok response", async () => {
    mockClient.GET.mockResolvedValueOnce({
      data: undefined,
      error: "Unauthorized",
      response: { ok: false, status: 401, headers: new Headers() },
    });

    const result = await getAssetHandler({ assetId: "asset_1" });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("HTTP 401");
  });
});
