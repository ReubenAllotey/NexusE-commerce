import { createHash } from "node:crypto";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_PIXELS = 24_000_000;
const SUPPORTED_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);

export class MediaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function readMediaBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let failed = false;
    const chunks = [];
    const fail = (error) => { if (!failed) { failed = true; chunks.length = 0; reject(error); } };
    if (Number(req.headers["content-length"]) > MAX_IMAGE_BYTES) {
      failed = true;
      req.resume();
      reject(new MediaError(413, "Image is too large. Select an image under 8 MB."));
      return;
    }
    req.on("data", (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) return fail(new MediaError(413, "Image is too large. Select an image under 8 MB."));
      chunks.push(chunk);
    });
    req.on("error", () => fail(new MediaError(400, "Image upload was interrupted.")));
    req.on("aborted", () => fail(new MediaError(400, "Image upload was interrupted.")));
    req.on("end", () => { if (!failed) resolve(Buffer.concat(chunks)); });
  });
}

export async function optimizeProductImage(input) {
  if (!Buffer.isBuffer(input) || !input.length) throw new MediaError(400, "Select an image to upload.");
  if (input.length > MAX_IMAGE_BYTES) throw new MediaError(413, "Image is too large. Select an image under 8 MB.");
  const { default: sharp } = await import("sharp");
  let image;
  let metadata;
  try {
    image = sharp(input, { limitInputPixels: MAX_PIXELS, failOn: "warning", animated: false });
    metadata = await image.metadata();
  } catch {
    throw new MediaError(415, "Select a valid JPEG, PNG, WebP or GIF image.");
  }
  if (!SUPPORTED_FORMATS.has(metadata.format) || (metadata.pages ?? 1) > 1) {
    throw new MediaError(415, "Select a still JPEG, PNG, WebP or GIF image. Animated images are not supported.");
  }
  let output;
  try {
    output = await image.rotate().resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new MediaError(415, "The image could not be decoded safely.");
  }
  if (output.data.length > MAX_OUTPUT_BYTES) throw new MediaError(413, "The optimized image is too large. Choose a smaller image.");
  return {
    assetId: createHash("sha256").update(output.data).digest("hex"),
    contentType: "image/webp",
    byteLength: output.data.length,
    width: output.info.width,
    height: output.info.height,
    content: output.data,
  };
}

export function mediaAssetPath(assetId) {
  if (!/^[a-f0-9]{64}$/.test(assetId)) throw new Error("Invalid media asset identifier.");
  return `/api/media/${assetId}.webp`;
}

export function getMediaAssetId(pathname) {
  return /^\/api\/media\/([a-f0-9]{64})\.webp$/.exec(pathname)?.[1] ?? null;
}
