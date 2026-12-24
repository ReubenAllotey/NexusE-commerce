import { createHash } from "node:crypto";
import { MAX_IMAGE_BYTES, mediaAssetPath, optimizeProductImage } from "./productMedia.js";

const sources = new Set(["main", "gallery", "option", "combination"]);

function decodeImage(value) {
  const match = /^data:image\/(?:jpeg|png|webp|gif);base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match || match[1].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) {
    throw new Error("Unsupported or oversized embedded image.");
  }
  const bytes = Buffer.from(match[1], "base64");
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString("base64") !== match[1]) {
    throw new Error("Invalid embedded image.");
  }
  return bytes;
}

async function rpc(client, name, args) {
  const result = await client.rpc(name, args);
  if (result.error) throw new Error("Catalog migration database request failed.");
  return result.data;
}

export async function catalogMediaInventory(client) {
  return (await rpc(client, "catalog_media_inventory")) ?? [];
}

export async function migrateCatalogMediaBatch({ client, database, optimize = optimizeProductImage }) {
  const rows = await rpc(client, "catalog_media_candidates", { p_limit: 5 });
  const result = { attempted: 0, migrated: 0, skipped: 0, failed: [] };
  const paths = new Map();
  for (const row of rows ?? []) {
    result.attempted++;
    if (!sources.has(row.source) || !row.row_id || typeof row.image !== "string") {
      result.failed.push({ source: "unknown", reason: "Invalid catalog reference." });
      continue;
    }
    try {
      let path = paths.get(row.image);
      if (!path) {
        const asset = await optimize(decodeImage(row.image));
        await database.storeAsset(asset);
        const stored = await database.getAsset(asset.assetId);
        if (!stored || stored.content_type !== "image/webp" ||
            stored.byte_length !== asset.byteLength ||
            !Buffer.isBuffer(stored.content) ||
            createHash("sha256").update(stored.content).digest("hex") !== asset.assetId) {
          throw new Error("Stored image verification failed.");
        }
        path = mediaAssetPath(asset.assetId);
        paths.set(row.image, path);
      }
      const replaced = await rpc(client, "catalog_media_replace", {
        p_source: row.source, p_row_id: row.row_id,
        p_original: row.image, p_replacement: path,
      });
      if (replaced === true) result.migrated++;
      else result.skipped++;
    } catch {
      result.failed.push({ source: row.source, rowId: row.row_id, reason: "Image could not be safely migrated; original reference retained." });
    }
  }
  return result;
}
