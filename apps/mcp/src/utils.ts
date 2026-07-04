import { CallToolResult } from "@modelcontextprotocol/sdk/types";

import { KarakeepAPISchemas } from "@karakeep/sdk";

export function toMcpToolError(
  error: KarakeepAPISchemas["Error"] | string | undefined,
): CallToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text:
          typeof error === "string"
            ? error
            : error
              ? JSON.stringify(error)
              : `Something went wrong`,
      },
    ],
  };
}

export function pickDefined<T extends object>(input: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(input) as (keyof T)[]) {
    if (input[key] !== undefined) {
      out[key] = input[key];
    }
  }
  return out;
}

export function compactTag(tag: KarakeepAPISchemas["Tag"]): string {
  const aiCount = tag.numBookmarksByAttachedType.ai ?? 0;
  const humanCount = tag.numBookmarksByAttachedType.human ?? 0;
  return `Tag ID: ${tag.id}
Name: ${tag.name}
Bookmarks: ${tag.numBookmarks} (human: ${humanCount}, ai: ${aiCount})`;
}

export function compactBookmark(
  bookmark: KarakeepAPISchemas["Bookmark"],
): string {
  let content: string;
  if (bookmark.content.type === "link") {
    content = `Bookmark type: link
Bookmarked URL: ${bookmark.content.url}
description: ${bookmark.content.description ?? ""}
author: ${bookmark.content.author ?? ""}
publisher: ${bookmark.content.publisher ?? ""}`;
  } else if (bookmark.content.type === "text") {
    content = `Bookmark type: text
  Source URL: ${bookmark.content.sourceUrl ?? ""}`;
  } else if (bookmark.content.type === "asset") {
    content = `Bookmark type: media
Asset ID: ${bookmark.content.assetId}
Asset type: ${bookmark.content.assetType}
Source URL: ${bookmark.content.sourceUrl ?? ""}`;
  } else {
    content = `Bookmark type: unknown`;
  }

  return `Bookmark ID: ${bookmark.id}
  Created at: ${bookmark.createdAt}
  Title: ${
    bookmark.title
      ? bookmark.title
      : ((bookmark.content.type === "link" ? bookmark.content.title : "") ?? "")
  }
  Summary: ${bookmark.summary ?? ""}
  Note: ${bookmark.note ?? ""}
  ${content}
  Tags: ${bookmark.tags.map((t) => t.name).join(", ")}`;
}

// Renders a page of bookmarks plus its pagination cursor, matching the
// "Next cursor:" convention used by search-bookmarks so every bookmark
// lister formats identically.
export function formatBookmarkPage(
  bookmarks: KarakeepAPISchemas["Bookmark"][],
  nextCursor: string | null,
): string {
  return `${bookmarks.map(compactBookmark).join("\n\n")}

Next cursor: ${nextCursor ? `'${nextCursor}'` : "no more pages"}`;
}

export function formatList(list: KarakeepAPISchemas["List"]): string {
  return `List ID: ${list.id}
Name: ${list.name}
Icon: ${list.icon}
Type: ${list.type}
Description: ${list.description ?? ""}
Parent ID: ${list.parentId ?? ""}
Query: ${list.query ?? ""}
Public: ${list.public}`;
}

export function compactHighlight(
  highlight: KarakeepAPISchemas["Highlight"],
): string {
  return `Highlight ID: ${highlight.id}
Color: ${highlight.color}
Text: ${highlight.text ?? ""}
Note: ${highlight.note ?? ""}
Offsets: ${highlight.startOffset}–${highlight.endOffset}
Created at: ${highlight.createdAt}`;
}

export function formatFeed(feed: KarakeepAPISchemas["Feed"]): string {
  return `Feed ID: ${feed.id}
Name: ${feed.name}
URL: ${feed.url}
Enabled: ${feed.enabled}
Import tags: ${feed.importTags}
Last fetch status: ${feed.lastFetchedStatus ?? "never"}
Last fetched at: ${feed.lastFetchedAt ?? "never"}
Last successful fetch at: ${feed.lastSuccessfulFetchAt ?? "never"}`;
}
