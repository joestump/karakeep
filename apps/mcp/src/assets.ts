import { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { z } from "zod";

import { karakeepClient, mcpServer } from "./shared";
import { toMcpToolError } from "./utils";

// Env-var references (not the resolved values) so nothing secret is ever
// returned to the agent. The agent runs these in the same environment the
// MCP server uses, where KARAKEEP_API_ADDR / KARAKEEP_API_KEY are set.
const ASSETS_URL = `$KARAKEEP_API_ADDR/api/v1/assets`;
const AUTH_HEADER = `-H "Authorization: Bearer $KARAKEEP_API_KEY"`;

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
  const curl = `curl -X POST "${ASSETS_URL}" \\
  ${AUTH_HEADER} \\
  -F 'file=@${target}'`;
  return {
    content: [
      {
        type: "text",
        text: `Binary data can't be streamed through this tool, so upload the file out-of-band with the command below. It reads KARAKEEP_API_ADDR / KARAKEEP_API_KEY from the environment; the server derives the content type from the file itself.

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

  const curl = `curl "${ASSETS_URL}/${assetId}" \\
  ${AUTH_HEADER} \\
  -o /path/to/save/the/file`;

  return {
    content: [
      {
        type: "text",
        text: `Asset ${assetId}
URL: ${ASSETS_URL}/${assetId}
Content type: ${contentType}
Size: ${size}

Download the bytes out-of-band (keeps them out of the model context). It reads KARAKEEP_API_ADDR / KARAKEEP_API_KEY from the environment:

${curl}`,
      },
    ],
  };
}

mcpServer.tool(
  "get-asset",
  `Get a Karakeep asset's URL, metadata (content type, size), and a ready-to-run curl command to download it by its assetId. Returns a reference, not the bytes, to keep binary data out of the model context.`,
  getAssetInputSchema,
  getAssetHandler,
);

const ASSET_TYPES = [
  "linkHtmlContent",
  "screenshot",
  "pdf",
  "assetScreenshot",
  "bannerImage",
  "fullPageArchive",
  "video",
  "bookmarkAsset",
  "precrawledArchive",
  "userUploaded",
  "avatar",
  "unknown",
] as const;

export const attachBookmarkAssetInputSchema = {
  bookmarkId: z
    .string()
    .min(1)
    .describe(`The id of the bookmark to attach the asset to.`),
  assetId: z
    .string()
    .min(1)
    .describe(
      `The id of an already-uploaded asset (from upload-asset / POST /assets).`,
    ),
  assetType: z
    .enum(ASSET_TYPES)
    .optional()
    .default("userUploaded")
    .describe(`How to classify the asset. Defaults to userUploaded.`),
};

export async function attachBookmarkAssetHandler({
  bookmarkId,
  assetId,
  assetType,
}: {
  bookmarkId: string;
  assetId: string;
  assetType?: (typeof ASSET_TYPES)[number];
}): Promise<CallToolResult> {
  const res = await karakeepClient.POST("/bookmarks/{bookmarkId}/assets", {
    params: { path: { bookmarkId } },
    body: { id: assetId, assetType: assetType ?? "userUploaded" },
  });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  const { id, assetType: type, fileName } = res.data;
  return {
    content: [
      {
        type: "text",
        text: `Attached asset ${id} (type: ${type}${
          fileName ? `, file: ${fileName}` : ""
        }) to bookmark ${bookmarkId}.`,
      },
    ],
  };
}

mcpServer.tool(
  "attach-bookmark-asset",
  `Attach a previously uploaded asset (image, PDF, screenshot, etc.) to a bookmark. Upload the file first with upload-asset to get its assetId, then call this. assetType classifies the asset (use userUploaded for arbitrary files).`,
  attachBookmarkAssetInputSchema,
  attachBookmarkAssetHandler,
);

export const replaceBookmarkAssetInputSchema = {
  bookmarkId: z.string().min(1).describe(`The id of the bookmark.`),
  assetId: z
    .string()
    .min(1)
    .describe(
      `The id of the asset currently attached (the one being replaced).`,
    ),
  newAssetId: z
    .string()
    .min(1)
    .describe(`The id of the already-uploaded asset to swap in.`),
};

export async function replaceBookmarkAssetHandler({
  bookmarkId,
  assetId,
  newAssetId,
}: {
  bookmarkId: string;
  assetId: string;
  newAssetId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.PUT(
    "/bookmarks/{bookmarkId}/assets/{assetId}",
    {
      params: { path: { bookmarkId, assetId } },
      body: { assetId: newAssetId },
    },
  );
  if (res.error) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Replaced asset ${assetId} with ${newAssetId} on bookmark ${bookmarkId}.`,
      },
    ],
  };
}

mcpServer.tool(
  "replace-bookmark-asset",
  `Replace an existing asset on a bookmark with a different, already-uploaded asset. Provide the bookmarkId, the assetId currently on the bookmark, and the newAssetId to swap in.`,
  replaceBookmarkAssetInputSchema,
  replaceBookmarkAssetHandler,
);

export const detachBookmarkAssetInputSchema = {
  bookmarkId: z.string().min(1).describe(`The id of the bookmark.`),
  assetId: z.string().min(1).describe(`The id of the asset to detach.`),
};

export async function detachBookmarkAssetHandler({
  bookmarkId,
  assetId,
}: {
  bookmarkId: string;
  assetId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.DELETE(
    "/bookmarks/{bookmarkId}/assets/{assetId}",
    {
      params: { path: { bookmarkId, assetId } },
    },
  );
  if (res.error) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Detached asset ${assetId} from bookmark ${bookmarkId}.`,
      },
    ],
  };
}

mcpServer.tool(
  "detach-bookmark-asset",
  `Detach an asset from a bookmark. This removes the association between the bookmark and the asset; it does not upload or download anything.`,
  detachBookmarkAssetInputSchema,
  detachBookmarkAssetHandler,
);
