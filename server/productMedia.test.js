import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { MAX_IMAGE_BYTES, optimizeProductImage, readMediaBody, getMediaAssetId, mediaAssetPath } from "./services/productMedia.js";
import { createMediaDatabase } from "./services/mediaDatabase.js";
import { prepareProductMedia, createProductImageUploader } from "../src/pages/Admin/products/productMediaUpload.js";

const assetId = "a".repeat(64);
const assetUrl = mediaAssetPath(assetId);
const data = "data:image/png;base64,AAAA";

test("real input is resized and converted to content-addressed WebP with deterministic deduplication", async () => {
  const input = await sharp({ create: { width: 1800, height: 900, channels: 4, background: "#ff000080" } }).png().toBuffer();
  const asset = await optimizeProductImage(input);
  assert.equal(asset.width, 1400);
  assert.equal(asset.height, 700);
  assert.equal(asset.contentType, "image/webp");
  assert.equal(asset.byteLength, asset.content.length);
  assert.equal((await sharp(asset.content).metadata()).hasAlpha, true);
  assert.equal((await optimizeProductImage(input)).assetId, asset.assetId);
  assert.equal(getMediaAssetId(mediaAssetPath(asset.assetId)), asset.assetId);
  assert.equal(getMediaAssetId("/api/media/../../secret.webp"), null);
});

test("invalid, unsupported and oversized image payloads are rejected", async () => {
  await assert.rejects(optimizeProductImage(Buffer.alloc(0)), { status: 400 });
  await assert.rejects(optimizeProductImage(Buffer.from("not an image")), { status: 415 });
  await assert.rejects(optimizeProductImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>')), { status: 415 });
  await assert.rejects(optimizeProductImage(Buffer.alloc(MAX_IMAGE_BYTES + 1)), { status: 413 });
});

test("bounded reader accepts a small upload and rejects oversized declared or streamed bodies", async () => {
  const stream = (headers = {}) => Object.assign(new PassThrough(), { headers });
  const valid = stream();
  const result = readMediaBody(valid);
  valid.end(Buffer.from("abc"));
  assert.equal((await result).toString(), "abc");
  const declared = stream({ "content-length": String(MAX_IMAGE_BYTES + 1) });
  await assert.rejects(readMediaBody(declared), { status: 413 });
  declared.end();
  const chunked = stream();
  const rejected = assert.rejects(readMediaBody(chunked), { status: 413 });
  chunked.end(Buffer.alloc(MAX_IMAGE_BYTES + 1));
  await rejected;
});

test("all editor image locations are converted and repeated images upload once", async () => {
  let count = 0;
  const values = { name: "test", mainImage: data, galleryImages: [{ src: data }, { src: "/existing.jpg" }], variationGroups: [{ options: [{ imageUrl: data }] }], variationCombinations: [{ imageUrl: data }] };
  const prepared = await prepareProductMedia(values, { upload: async () => { count++; return assetUrl; } });
  assert.equal(count, 1);
  assert.equal(prepared.mainImage, assetUrl);
  assert.equal(prepared.galleryImages[0].src, assetUrl);
  assert.equal(prepared.galleryImages[1].src, "/existing.jpg");
  assert.equal(prepared.variationGroups[0].options[0].imageUrl, assetUrl);
  assert.equal(prepared.variationCombinations[0].imageUrl, assetUrl);
  assert.equal(values.mainImage, data);
  assert.equal(prepared.name, values.name);
});

test("an image failure aborts preparation instead of saving embedded data", async () => {
  await assert.rejects(prepareProductMedia({ mainImage: data }, { upload: async () => { throw Error("storage down"); } }), /storage down/);
  await assert.rejects(prepareProductMedia({ mainImage: "data:image/svg+xml;base64,AAAA" }), /unsupported/);
  assert.equal((await prepareProductMedia({ mainImage: assetUrl })).mainImage, assetUrl);
});

test("upload sends bytes with an admin token and only accepts a canonical media path", async () => {
  const upload = createProductImageUploader({
    getAccessToken: async () => "test-token",
    fetchImpl: async (url, options) => {
      assert.equal(url, "/api/admin/media/upload");
      assert.equal(options.headers.Authorization, "Bearer test-token");
      assert.deepEqual([...options.body], [0, 0, 0]);
      return { ok: true, json: async () => ({ ok: true, url: assetUrl }) };
    },
  });
  assert.equal(await upload(data), assetUrl);
  await assert.rejects(createProductImageUploader({ getAccessToken: async () => null })(data), /session expired/);
  await assert.rejects(createProductImageUploader({ getAccessToken: async () => "token", fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, url: "https://other.example/image" }) }) })(data), /upload failed/);
});

test("storage uses parameterized queries and checks retrieved binary data", async () => {
  const content = Buffer.from([1, 2]);
  const calls = [];
  const db = createMediaDatabase({ env: { DATABASE_URL: "mysql://a:b@localhost/media" }, createPool: () => ({
    execute: async (query, params) => {
      calls.push([query.sql, params]);
      return [[{ content_type: "image/webp", byte_length: 2, content }]];
    },
  }) });
  await db.storeAsset({ assetId, contentType: "image/webp", byteLength: 2, width: 1, height: 1, content });
  assert.match(calls[0][0], /ON DUPLICATE KEY UPDATE/);
  assert.deepEqual(calls[0][1], [assetId, "image/webp", 2, 1, 1, content]);
  assert.deepEqual((await db.getAsset(assetId)).content, content);
  assert.equal(await db.getAsset("bad"), null);
  await db.getAsset(assetId, { metadataOnly: true });
  assert.match(calls[2][0], /SELECT content_type, byte_length FROM/);
});

test("upload is restricted to administrators and delivery is immutable", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const upload = server.slice(server.indexOf("async function handleProductMediaUpload"), server.indexOf("async function serveProductMedia"));
  assert.ok(upload.indexOf("if (!admin.ok)") < upload.indexOf("await readMediaBody"));
  assert.match(upload, /mediaDatabase.storeAsset/);
  assert.match(server, /public, max-age=31536000, immutable/);
  assert.match(server, /res.writeHead\(304, headers\)/);
});
