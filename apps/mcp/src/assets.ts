import fs from "node:fs";
import path from "node:path";

import { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { z } from "zod";

import { karakeepClient, mcpServer } from "./shared";
import { toMcpToolError } from "./utils";

export const uploadAssetInputSchema = {
  filePath: z
    .string()
    .optional()
    .describe(
      `Path to a file on the machine running this MCP server. Provide either filePath or data (with fileName), not both.`,
    ),
  data: z
    .string()
    .optional()
    .describe(
      `Base64-encoded file bytes. Must be accompanied by fileName. Provide either data or filePath, not both.`,
    ),
  fileName: z
    .string()
    .optional()
    .describe(
      `File name to record for the asset. Required when uploading via data; ignored when filePath is given (its basename is used).`,
    ),
  contentType: z
    .string()
    .optional()
    .describe(
      `Optional MIME type override (e.g. image/png). The server ultimately determines the stored contentType.`,
    ),
};

export async function uploadAssetHandler({
  filePath,
  data,
  fileName,
  contentType,
}: {
  filePath?: string;
  data?: string;
  fileName?: string;
  contentType?: string;
}): Promise<CallToolResult> {
  const hasPath = typeof filePath === "string" && filePath.length > 0;
  const hasData = typeof data === "string" && data.length > 0;
  if (hasPath === hasData) {
    return toMcpToolError(
      `upload-asset requires exactly one of filePath or data (base64).`,
    );
  }

  let buffer: Buffer;
  let name: string;
  if (hasPath) {
    try {
      buffer = fs.readFileSync(filePath as string);
    } catch (e) {
      return toMcpToolError(
        `Failed to read file at ${filePath}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
    name = path.basename(filePath as string);
  } else {
    if (!fileName) {
      return toMcpToolError(
        `upload-asset requires fileName when uploading base64 data.`,
      );
    }
    buffer = Buffer.from(data as string, "base64");
    name = fileName;
  }

  const blob = new Blob(
    [new Uint8Array(buffer)],
    contentType ? { type: contentType } : {},
  );
  const formData = new FormData();
  formData.append("file", blob, name);

  const res = await karakeepClient.POST("/assets", {
    body: formData as unknown as { file: unknown },
    // Pass the FormData through untouched so fetch sets the multipart
    // boundary itself; the client's global JSON Content-Type header would
    // otherwise corrupt the request, so unset it for this call.
    bodySerializer: (b) => b,
    headers: { "Content-Type": null },
  });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  const { assetId, contentType: ct, size, fileName: fn } = res.data;
  return {
    content: [
      {
        type: "text",
        text: `Uploaded asset
Asset ID: ${assetId}
Content type: ${ct}
Size: ${size} bytes
File name: ${fn}

Next step: attach this asset to a bookmark using its Asset ID.`,
      },
    ],
  };
}

mcpServer.tool(
  "upload-asset",
  `Upload a binary file as a new asset in Karakeep. Returns the asset's metadata, including its assetId — the required first step before attaching an asset to a bookmark. Provide the file either as a path on the machine running this MCP server (filePath) or as base64-encoded bytes (data) with a fileName.`,
  uploadAssetInputSchema,
  uploadAssetHandler,
);

export const getAssetInputSchema = {
  assetId: z.string().min(1).describe(`The id of the asset to download.`),
};

export async function getAssetHandler({
  assetId,
}: {
  assetId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.GET("/assets/{assetId}", {
    params: { path: { assetId } },
    parseAs: "arrayBuffer",
  });
  if (!res.response.ok) {
    return toMcpToolError(
      `Failed to fetch asset ${assetId} (HTTP ${res.response.status}).`,
    );
  }

  const arrayBuffer = res.data as unknown as ArrayBuffer;
  const bytes = new Uint8Array(arrayBuffer);
  const base64 = Buffer.from(bytes).toString("base64");
  const mimeType =
    res.response.headers.get("content-type") ?? "application/octet-stream";

  if (mimeType.startsWith("image/")) {
    return {
      content: [{ type: "image", data: base64, mimeType }],
    };
  }

  return {
    content: [
      {
        type: "text",
        text: `Asset ${assetId}
Content type: ${mimeType}
Size: ${bytes.byteLength} bytes`,
      },
      {
        type: "resource",
        resource: {
          uri: `karakeep://assets/${assetId}`,
          mimeType,
          blob: base64,
        },
      },
    ],
  };
}

mcpServer.tool(
  "get-asset",
  `Download the binary content of a Karakeep asset by its assetId (e.g. an uploaded image or PDF). Images are returned inline; other assets return a short metadata summary plus the raw bytes as an embedded resource.`,
  getAssetInputSchema,
  getAssetHandler,
);
