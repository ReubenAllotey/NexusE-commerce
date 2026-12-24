// Only the authenticated product editor calls this API. Nothing is written to
// Supabase until every selected image has a durable storage URL.
export async function prepareProductMedia(values, { upload } = {}) {
  const cached = new Map();
  async function replaceImage(source) {
    const value = String(source ?? "").trim();
    if (!/^data:/i.test(value)) return value;
    if (!/^data:image\/(?:jpeg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)) {
      throw new Error("Please replace unsupported images with JPEG, PNG or WebP files.");
    }
    if (!cached.has(value)) cached.set(value, await upload(value));
    return cached.get(value);
  }
  const result = { ...values, mainImage: await replaceImage(values.mainImage) };
  result.galleryImages = [];
  for (const image of values.galleryImages ?? []) {
    result.galleryImages.push({ ...image, src: await replaceImage(image.src) });
  }
  result.variationGroups = [];
  for (const group of values.variationGroups ?? []) {
    const options = [];
    for (const option of group.options ?? []) options.push({ ...option, imageUrl: await replaceImage(option.imageUrl) });
    result.variationGroups.push({ ...group, options });
  }
  result.variationCombinations = [];
  for (const combination of values.variationCombinations ?? []) {
    result.variationCombinations.push({ ...combination, imageUrl: await replaceImage(combination.imageUrl) });
  }
  return result;
}

export function createProductImageUploader({ getAccessToken, fetchImpl = fetch } = {}) {
  return async (dataUrl) => {
    const token = await getAccessToken();
    if (!token) throw new Error("Your admin session expired. Please sign in again.");
    const encoded = dataUrl.slice(dataUrl.indexOf(",") + 1);
    if (encoded.length > Math.ceil(8 * 1024 * 1024 / 3) * 4) throw new Error("Image is too large. Select an image under 8 MB.");
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    const response = await fetchImpl("/api/admin/media/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok || !/^\/api\/media\/[a-f0-9]{64}\.webp$/.test(result.url)) {
      throw new Error(result.message || "Image upload failed. Your product was not saved. Please retry.");
    }
    return result.url;
  };
}
