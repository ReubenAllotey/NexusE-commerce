// The card has a square media area. A near-square image can fill it
// with at most 5% trimmed off its longer dimension. Keep the entire
// photograph visible when covering would require a larger crop.
export function getCardImageFit(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "pending";
  }
  return Math.min(width, height) / Math.max(width, height) >= 0.95 ? "cover" : "contain";
}
