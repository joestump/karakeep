import { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { z } from "zod";

import { apiKey, karakeepClient, mcpServer, serverAddr } from "./shared";
import { toMcpToolError } from "./utils";

const assetsUrl = `${serverAddr}/api/v1/assets`;

export const uploadAssetInputSchema = {
  filePath: z
    .string()
    .optional()
    .describe(
      `Optional path to the local file to upload; baked into the returned curl command. If omitted, a placeholder is used.`,
    ),
};

export async function uploadAssetHandler({
  filePath,
}: {
  filePath?: string;
}): Promise<CallToolResult> {
  const target =
    filePath && filePath.length > 0 ? filePath : "/path/to/your/file";
  const curl = `curl -X POST '${assetsUrl}' \\
  -H 'Authorization: Bearer ${apiKey}' \\
  -F 'file=@${target}'`;
  return {
    content: [
      {
        type: "text",
        text: `Binary data can't be streamed through this tool, so upload the file out-of-band with the command below. The server derives the content type from the file itself.

${curl}

The response is JSON of the form:
  { "assetId": "...", "contentType": "...", "size": 123, "fileName": "..." }

Read the assetId from that response, then attach it to a bookmark with attach-bookmark-asset.`,
      },
    ],
  };
}

mcpServer.tool(
  "upload-asset",
  `Get a ready-to-run curl command to upload a file to Karakeep as a new asset. The bytes are uploaded out-of-band (not through this tool) to keep binary data out of the model context. Run the command, then read the returned assetId to attach the asset to a bookmark.`,
  uploadAssetInputSchema,
  uploadAssetHandler,
);

export const getAssetInputSchema = {
  assetId: z.string().min(1).describe(`The id of the asset.`),
};

export async function getAssetHandler({
  assetId,
}: {
  assetId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.GET("/assets/{assetId}", {
    params: { path: { assetId } },
    parseAs: "stream",
  });
  if (!res.response.ok) {
    return toMcpToolError(
      `Failed to fetch asset ${assetId} (HTTP ${res.response.status}).`,
    );
  }

  // Read metadata from the response headers only; never pull the bytes into
  // the model context. Cancel the body stream so it isn't buffered.
  const stream = res.data as ReadableStream<Uint8Array> | null | undefined;
  if (stream) {
    try {
      await stream.cancel();
    } catch {
      // ignore — we only wanted the headers
    }
  }

  const contentType = res.response.headers.get("content-type") ?? "unknown";
  const contentLength = res.response.headers.get("content-length");
  const size = contentLength ? `${contentLength} bytes` : "unknown";

  return {
    content: [
      {
        type: "text",
        text: `Asset ${assetId}
URL: ${assetsUrl}/${assetId}
Content type: ${contentType}
Size: ${size}

Downloading the URL requires an "Authorization: Bearer <KARAKEEP_API_KEY>" header (the same key this server uses).`,
      },
    ],
  };
}

mcpServer.tool(
  "get-asset",
  `Get a Karakeep asset's URL and metadata (content type, size) by its assetId. Returns a reference, not the bytes, to keep binary data out of the model context — fetch the URL out-of-band if you need the file.`,
  getAssetInputSchema,
  getAssetHandler,
);
