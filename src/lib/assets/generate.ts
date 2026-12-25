/** Images and sounds made with the project owner's own keys, under the same limits as model calls. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";
import { releaseCall, reserveCall, settleAsset } from "@/lib/agents/budget";
import { getCredential, getSoundKey } from "@/lib/agents/keys";
import { projectEnv } from "@/lib/variables";
import type { Sandboxes } from "@/sandbox";
import { workspacePath } from "@/sandbox/paths";

import {
  extension, IMAGE_MODELS, IMAGE_PROVIDERS, MAX_ASSET_BYTES, MAX_SECONDS, MIN_SECONDS, SOUND_MODEL,
  SOUND_PROVIDER, SOUND_USD_PER_MINUTE, type ImageProvider,
} from "./shared";
import { msg } from "@/lib/i18n";

export class AssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetError";
  }
}

export type AssetRequest = {
  kind: "image" | "sound";
  path: string;
  prompt: string;
  provider?: ImageProvider;
  /** Images: a see-through background, for sprites. OpenAI only. */
  transparent?: boolean;
  /** Sounds. */
  seconds?: number;
  loop?: boolean;
};

type Made = { data: Buffer; inputTokens: number; outputTokens: number; costUsd: number };
type Fetch = typeof fetch;

/** Who can generate what, so that agents are only offered what would work. */
export async function assetSources(db: Db, userId: string) {
  const images: ImageProvider[] = [];
  for (const provider of IMAGE_PROVIDERS) if (await getCredential(db, userId, provider)) images.push(provider);
  return { images, sound: Boolean(await getSoundKey(db, userId)) };
}

async function answered(response: Response) {
  if (response.ok) return response;
  const detail = (await response.text().catch(() => "")).slice(0, 500);
  throw new AssetError(msg(`The provider answered ${response.status}: ${detail}`));
}

const FORMATS: Record<string, string> = { png: "png", jpg: "jpeg", jpeg: "jpeg", webp: "webp" };

/** Estimates are reserved before the call; reported usage replaces them after it. */
const IMAGE_ESTIMATE = {
  openai: { outputTokens: 4200, inputUsd: 5, outputUsd: 30 },
  google: { outputTokens: 1120, inputUsd: 0.25, outputUsd: 30 },
};

async function openaiImage(key: string, request: AssetRequest, send: Fetch, signal?: AbortSignal) {
  const response = await answered(await send("https://api.openai.com/v1/images/generations", {
    method: "POST", signal,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: IMAGE_MODELS.openai, prompt: request.prompt, size: "1024x1024", quality: "medium",
      output_format: FORMATS[extension(request.path)],
      ...(request.transparent && { background: "transparent" }),
    }),
  }));
  const body = await response.json();
  return { data: body.data?.[0]?.b64_json as string | undefined, input: body.usage?.input_tokens, output: body.usage?.output_tokens };
}

async function googleImage(key: string, request: AssetRequest, send: Fetch, signal?: AbortSignal) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODELS.google}:generateContent`;
  const response = await answered(await send(url, {
    method: "POST", signal,
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: request.prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"] },
    }),
  }));
  const body = await response.json();
  const parts: { inlineData?: { data?: string } }[] = body.candidates?.[0]?.content?.parts ?? [];
  return {
    data: parts.find((p) => p.inlineData?.data)?.inlineData?.data,
    input: body.usageMetadata?.promptTokenCount, output: body.usageMetadata?.candidatesTokenCount,
  };
}

/** The extension the bytes call for, since a provider may not send the format asked for. */
function imageExtension(data: Buffer) {
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (data[0] === 0xff && data[1] === 0xd8) return "jpg";
  if (data.subarray(8, 12).toString() === "WEBP") return "webp";
  return null;
}

type Input = {
  db: Db;
  projectId: string;
  runId: string;
  sandbox: Pick<Sandboxes, "writeFile">;
  checkout: string;
  request: AssetRequest;
  signal?: AbortSignal;
  send?: Fetch;
};

/** Returns where the file was written, and what it cost. */
export async function generateAsset({ db, projectId, runId, sandbox, checkout, request, signal, send = fetch }: Input) {
  const prompt = request.prompt.trim().slice(0, 4000);
  if (!prompt) throw new AssetError(msg("Describe what to make."));
  // Everything about the path is checked before anything is paid for.
  let path = workspacePath(request.path);
  const ext = extension(path);
  if (request.kind === "sound" ? ext !== "mp3" : !FORMATS[ext]) {
    throw new AssetError(request.kind === "sound" ? msg("A generated sound is saved as .mp3.") : msg("A generated image is saved as .png, .jpg or .webp."));
  }
  if (path.split("/").includes(".git")) throw new AssetError(msg("That folder belongs to git."));
  const { scrub } = await projectEnv(db, projectId);
  if (scrub(prompt) !== prompt) throw new AssetError(msg("The description holds a secret value of the project, so it is not sent."));
  const [{ userId }] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId));

  let provider: string, model: string, key: string, estimate: Omit<Made, "data">;
  let make: () => Promise<Made>;
  const inputTokens = Math.ceil(prompt.length / 4);

  if (request.kind === "sound") {
    const own = await getSoundKey(db, userId);
    if (!own) throw new AssetError(msg("No ElevenLabs key. Add one in Settings to make sounds."));
    const seconds = Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, request.seconds || 2));
    [provider, model, key] = [SOUND_PROVIDER, SOUND_MODEL, own];
    // Sound is billed by length. The tokens are nominal, so that token budgets hold it back too.
    estimate = { inputTokens: 0, outputTokens: Math.ceil(seconds * 100), costUsd: (seconds / 60) * SOUND_USD_PER_MINUTE };
    make = async () => {
      const response = await answered(await send("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
        method: "POST", signal,
        headers: { "xi-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ text: prompt, model_id: SOUND_MODEL, duration_seconds: seconds, loop: Boolean(request.loop) }),
      }));
      return { ...estimate, data: Buffer.from(await response.arrayBuffer()) };
    };
  } else {
    const sources = await assetSources(db, userId);
    const chosen = request.provider ?? sources.images[0];
    if (!chosen || !sources.images.includes(chosen)) throw new AssetError(msg("No OpenAI or Google key. Add one in Settings to make images."));
    if (request.transparent && chosen !== "openai") throw new AssetError(msg("Only OpenAI makes transparent backgrounds."));
    [provider, model, key] = [chosen, IMAGE_MODELS[chosen], (await getCredential(db, userId, chosen))!.apiKey];
    const price = IMAGE_ESTIMATE[chosen];
    const cost = (input: number, output: number) => (input * price.inputUsd + output * price.outputUsd) / 1_000_000;
    estimate = { inputTokens, outputTokens: price.outputTokens, costUsd: cost(inputTokens, price.outputTokens) };
    make = async () => {
      const result = await (chosen === "openai" ? openaiImage : googleImage)(key, request, send, signal);
      if (!result.data) throw new AssetError(msg("The provider returned no image. Try another description."));
      const used = { inputTokens: result.input ?? inputTokens, outputTokens: result.output ?? price.outputTokens };
      return { ...used, costUsd: cost(used.inputTokens, used.outputTokens), data: Buffer.from(result.data, "base64") };
    };
  }

  const id = await reserveCall(db, {
    provider: provider as ImageProvider, model, projectId, runId, slot: "builder",
    inputTokens: estimate.inputTokens, outputTokens: estimate.outputTokens, fixedCostUsd: estimate.costUsd,
  });
  let made: Made;
  try {
    made = await make();
  } catch (error) {
    // A refusal costs nothing. A stopped or broken call may still be billed, so its estimate stays.
    if (error instanceof AssetError) await releaseCall(db, id);
    throw error;
  }
  await settleAsset(db, id, made.inputTokens, made.outputTokens, made.costUsd);
  if (made.data.length > MAX_ASSET_BYTES) throw new AssetError(msg("The file the provider sent is too large."));
  if (request.kind === "image") {
    const actual = imageExtension(made.data);
    if (actual && FORMATS[actual] !== FORMATS[ext]) path = `${path.slice(0, -ext.length)}${actual}`;
  }
  await sandbox.writeFile(checkout, path, made.data, undefined, MAX_ASSET_BYTES);
  return { path, costUsd: made.costUsd };
}
