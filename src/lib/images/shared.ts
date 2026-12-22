/** Limits and sizing for images in chat, used by the browser and the server. */
export const MAX_IMAGES = 4;
/** Keeps four base64 images under the proxy's 10 MB request body limit. */
export const MAX_IMAGE_BYTES = 1_200_000;
/** Longer edges are scaled down in the browser; models gain little beyond this. */
export const MAX_EDGE = 1568;

export type ImageInfo = { id: string; name: string; width: number; height: number };

/** About what a model charges for an image of this size. */
export const imageTokens = ({ width, height }: { width: number; height: number }) => Math.ceil((width * height) / 750);

export function fit(width: number, height: number, max = MAX_EDGE) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
