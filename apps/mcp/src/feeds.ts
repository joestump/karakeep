import { CallToolResult } from "@modelcontextprotocol/sdk/types";
import { z } from "zod";

import type { KarakeepAPISchemas } from "@karakeep/sdk";
import {
  zNewFeedSchema,
  zUpdateFeedSchema,
} from "@karakeep/shared/types/feeds";

import { karakeepClient, mcpServer } from "./shared";
import { pickDefined, toMcpToolError } from "./utils";

function formatFeed(feed: KarakeepAPISchemas["Feed"]): string {
  return `Feed ID: ${feed.id}
Name: ${feed.name}
URL: ${feed.url}
Enabled: ${feed.enabled}
Import tags: ${feed.importTags}
Last fetch status: ${feed.lastFetchedStatus ?? "never"}
Last fetched at: ${feed.lastFetchedAt ?? "never"}
Last successful fetch at: ${feed.lastSuccessfulFetchAt ?? "never"}`;
}

export async function listFeedsHandler(): Promise<CallToolResult> {
  const res = await karakeepClient.GET("/feeds", { params: {} });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: res.data.feeds.map(formatFeed).join("\n\n"),
      },
    ],
  };
}

mcpServer.tool(
  "list-feeds",
  `List all configured RSS feeds with their fetch status. Returns every feed in one response (no pagination).`,
  listFeedsHandler,
);

const newFeedShape = zNewFeedSchema.shape;

export const createFeedInputSchema = {
  name: newFeedShape.name.describe(`Display name for the feed.`),
  url: newFeedShape.url.describe(`The RSS/Atom feed URL to subscribe to.`),
  enabled: newFeedShape.enabled.describe(
    `Whether Karakeep polls this feed automatically.`,
  ),
  importTags: newFeedShape.importTags.describe(
    `Whether to import tags from feed items. Defaults to false.`,
  ),
};

export async function createFeedHandler({
  name,
  url,
  enabled,
  importTags,
}: {
  name: string;
  url: string;
  enabled: boolean;
  importTags?: boolean;
}): Promise<CallToolResult> {
  const res = await karakeepClient.POST("/feeds", {
    body: { name, url, enabled, importTags },
  });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Feed "${name}" created with id ${res.data.id}.`,
      },
    ],
  };
}

mcpServer.tool(
  "create-feed",
  `Create a new RSS feed subscription. Provide a display name and the feed URL. Set enabled to control whether Karakeep polls it automatically, and importTags to import tags from feed items.`,
  createFeedInputSchema,
  createFeedHandler,
);

export const getFeedInputSchema = {
  feedId: z.string().min(1).describe(`The id of the feed to retrieve.`),
};

export async function getFeedHandler({
  feedId,
}: {
  feedId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.GET("/feeds/{feedId}", {
    params: { path: { feedId } },
  });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  return {
    content: [{ type: "text", text: formatFeed(res.data) }],
  };
}

mcpServer.tool(
  "get-feed",
  `Retrieve a single RSS feed by its id, including its last-fetch status and timestamps.`,
  getFeedInputSchema,
  getFeedHandler,
);

const sharedFeedEditShape = zUpdateFeedSchema.omit({ feedId: true }).shape;

const updateFeedFields = {
  name: sharedFeedEditShape.name.describe(`New display name for the feed.`),
  url: sharedFeedEditShape.url.describe(`New feed URL.`),
  enabled: sharedFeedEditShape.enabled.describe(
    `Whether Karakeep polls this feed automatically.`,
  ),
  importTags: sharedFeedEditShape.importTags.describe(
    `Whether to import tags from feed items.`,
  ),
};

export const updateFeedInputSchema = {
  feedId: z.string().min(1).describe(`The id of the feed to update.`),
  ...updateFeedFields,
};

export type UpdateFeedInput = z.infer<
  z.ZodObject<typeof updateFeedInputSchema>
>;
type UpdateFeedBody = Omit<UpdateFeedInput, "feedId">;

export async function updateFeedHandler(
  input: UpdateFeedInput,
): Promise<CallToolResult> {
  const { feedId, ...rest } = input;
  const body: UpdateFeedBody = pickDefined(rest);

  if (Object.keys(body).length === 0) {
    return toMcpToolError(
      `update-feed requires at least one field to update (name, url, enabled, or importTags).`,
    );
  }

  const res = await karakeepClient.PATCH("/feeds/{feedId}", {
    params: { path: { feedId } },
    body,
  });
  if (!res.data) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Feed ${res.data.id} updated.

${formatFeed(res.data)}`,
      },
    ],
  };
}

mcpServer.tool(
  "update-feed",
  `Update an RSS feed. Only the fields you pass are changed. You can rename it, change the URL, enable/disable polling, or toggle tag import.`,
  updateFeedInputSchema,
  updateFeedHandler,
);

export const deleteFeedInputSchema = {
  feedId: z.string().min(1).describe(`The id of the feed to delete.`),
};

export async function deleteFeedHandler({
  feedId,
}: {
  feedId: string;
}): Promise<CallToolResult> {
  const getRes = await karakeepClient.GET("/feeds/{feedId}", {
    params: { path: { feedId } },
  });
  if (!getRes.data) {
    return toMcpToolError(getRes.error);
  }
  const { id, name } = getRes.data;

  const delRes = await karakeepClient.DELETE("/feeds/{feedId}", {
    params: { path: { feedId: id } },
  });
  if (delRes.error) {
    return toMcpToolError(delRes.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Deleted feed "${name}" (id: ${id}). Bookmarks already imported from this feed are not deleted.`,
      },
    ],
  };
}

mcpServer.tool(
  "delete-feed",
  `Delete an RSS feed by id. This stops future polling. Bookmarks already imported from the feed are not deleted.`,
  deleteFeedInputSchema,
  deleteFeedHandler,
);

export const fetchFeedInputSchema = {
  feedId: z.string().min(1).describe(`The id of the feed to fetch now.`),
};

export async function fetchFeedHandler({
  feedId,
}: {
  feedId: string;
}): Promise<CallToolResult> {
  const res = await karakeepClient.POST("/feeds/{feedId}/fetch", {
    params: { path: { feedId } },
  });
  if (res.error) {
    return toMcpToolError(res.error);
  }
  return {
    content: [
      {
        type: "text",
        text: `Fetch enqueued for feed ${feedId}. Use get-feed to check its status.`,
      },
    ],
  };
}

mcpServer.tool(
  "fetch-feed",
  `Trigger an immediate fetch of an RSS feed. The fetch runs asynchronously in the background; this returns as soon as the job is enqueued, not when it completes. Use get-feed afterwards to check lastFetchedStatus.`,
  fetchFeedInputSchema,
  fetchFeedHandler,
);
