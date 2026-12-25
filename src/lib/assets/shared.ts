/** Game assets in a repository: which files they are, and what generating them costs. Used by both sides. */
export type AssetKind = "image" | "sound" | "model";

const TYPES: Record<string, [AssetKind, string]> = {
  png: ["image", "image/png"], jpg: ["image", "image/jpeg"], jpeg: ["image", "image/jpeg"],
  gif: ["image", "image/gif"], webp: ["image", "image/webp"], bmp: ["image", "image/bmp"],
  svg: ["image", "image/svg+xml"], avif: ["image", "image/avif"],
  mp3: ["sound", "audio/mpeg"], wav: ["sound", "audio/wav"], ogg: ["sound", "audio/ogg"],
  m4a: ["sound", "audio/mp4"], flac: ["sound", "audio/flac"],
  glb: ["model", "model/gltf-binary"], gltf: ["model", "model/gltf+json"], obj: ["model", "text/plain"],
  stl: ["model", "model/stl"], fbx: ["model", "application/octet-stream"],
};

/** Also the limit of a replacement: the proxy cuts request bodies at 10 MB. */
export const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;
export const MAX_ASSET_BYTES = 16 * 1024 * 1024;

export const extension = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
export const assetKind = (path: string): AssetKind | null => TYPES[extension(path)]?.[0] ?? null;
export const assetType = (path: string) => TYPES[extension(path)]?.[1] ?? "application/octet-stream";

export const IMAGE_PROVIDERS = ["openai", "google"] as const;
export type ImageProvider = (typeof IMAGE_PROVIDERS)[number];
export const IMAGE_MODELS: Record<ImageProvider, string> = {
  openai: "gpt-image-2.5-flare",
  google: "gemini-3.1-flash-lite-image",
};
export const SOUND_PROVIDER = "elevenlabs";
export const SOUND_MODEL = "eleven_text_to_sound_v2";
export const ASSET_MODELS = [...Object.values(IMAGE_MODELS), SOUND_MODEL];
export const MIN_SECONDS = 0.5;
export const MAX_SECONDS = 30;
export const SOUND_USD_PER_MINUTE = 0.12;
