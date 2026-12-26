"use client";

/** Images in chat: adding them to a message, and showing them. */
import { ImagePlus, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";

import { T, useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { fit, imageTokens, MAX_EDGE, MAX_IMAGE_BYTES, MAX_IMAGES } from "@/lib/images/shared";

export type Attachment = { key: string; name: string; url: string; data: string; width: number; height: number };

const MAX_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;

/** Scales the image down and encodes it again, which also drops its metadata. */
async function prepare(file: File): Promise<Attachment> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  try {
    for (let max = MAX_EDGE; ; max = Math.round(max * 0.75)) {
      const size = fit(bitmap.width, bitmap.height, max);
      Object.assign(canvas, size);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      // PNG keeps text in screenshots sharp; photos and large screens need JPEG.
      let url = canvas.toDataURL("image/png");
      if (url.length > MAX_BASE64) {
        // JPEG has no transparency, so put white behind the image.
        context.globalCompositeOperation = "destination-over";
        context.fillStyle = "white";
        context.fillRect(0, 0, size.width, size.height);
        url = canvas.toDataURL("image/jpeg", 0.85);
      }
      const data = url.slice(url.indexOf(",") + 1);
      if (data.length <= MAX_BASE64) return { key: Math.random().toString(36).slice(2), name: file.name || "image", url, data, ...size };
    }
  } finally {
    bitmap.close();
  }
}

export function useAttachments() {
  const tr = useT();
  const [images, setImages] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(0);
  const [dragging, setDragging] = useState(false);
  const count = useRef(0);
  useEffect(() => void (count.current = images.length), [images]);

  const add = useCallback(async (files: File[]) => {
    const chosen = files.slice(0, Math.max(0, MAX_IMAGES - count.current));
    setProblem(chosen.length < files.length ? tr("A message can have {MAX_IMAGES} images.", { MAX_IMAGES: MAX_IMAGES }) : "");
    count.current += chosen.length;
    setBusy((n) => n + 1);
    for (const file of chosen) {
      try {
        const image = await prepare(file);
        setImages((all) => [...all, image].slice(0, MAX_IMAGES));
      } catch {
        count.current -= 1;
        setProblem(tr("Could not read {a0} as an image. Use PNG, JPEG, WebP or GIF.", { a0: file.name || "that file" }));
      }
    }
    setBusy((n) => n - 1);
  }, [tr]);

  const files = (list: FileList) => [...list].filter((f) => f.type.startsWith("image/"));
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes(tr("Files"));

  return {
    images,
    problem,
    busy: busy > 0,
    dragging,
    add,
    remove: (key: string) => {
      setProblem("");
      setImages((all) => all.filter((i) => i.key !== key));
    },
    clear: () => {
      setProblem("");
      setImages([]);
    },
    onPaste(event: ClipboardEvent) {
      const pasted = files(event.clipboardData.files);
      if (!pasted.length) return;
      // Text copied along with a picture of itself is still pasted as text.
      if (!event.clipboardData.getData("text/plain")) event.preventDefault();
      void add(pasted);
    },
    drop: {
      onDragOver(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      },
      onDragLeave(event: DragEvent) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop(event: DragEvent) {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        void add([...event.dataTransfer.files]);
      },
    },
  };
}

export function AttachButton({ onPick }: { onPick: (files: File[]) => void }) {
  const tr = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input} type="file" accept="image/*" multiple hidden
        onChange={(e) => {
          onPick([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <Button type="button" variant="ghost" size="icon" aria-label={tr("Attach images")} title={tr("Attach images (or paste, or drop)")}
        onClick={() => input.current?.click()}>
        <ImagePlus />
      </Button>
    </>
  );
}

/** A thumbnail that opens at full size. */
export function Thumbnail({ src, name, onReuse, className = "size-16" }: {
  src: string; name: string; onReuse?: () => void; className?: string;
}) {
  const tr = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" aria-label={tr("View {name}", { name: name })} title={name} onClick={() => dialog.current?.showModal()}
        className={`focus-visible:ring-ring block overflow-hidden rounded-md border focus-visible:ring-2 focus-visible:outline-none ${className}`}>
        {/* Data URLs and private files, which next/image cannot optimize. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} className="bg-background size-full object-contain" />
      </button>
      <dialog ref={dialog} aria-label={name} onClick={() => dialog.current?.close()}
        className="bg-popover text-popover-foreground m-auto max-h-[92dvh] max-w-[92vw] rounded-lg border p-3 backdrop:bg-black/70">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={name} className="mx-auto max-h-[75dvh] max-w-full object-contain" />
        <div className="mt-2 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground mr-auto truncate">{name}</span>
          {onReuse && <Button type="button" size="sm" variant="outline" onClick={onReuse}><T k="Attach again" /></Button>}
          <Button type="button" size="sm"><T k="Close" /></Button>
        </div>
      </dialog>
    </>
  );
}

type Vision = { agent: string; model: string; sees: boolean | null };

/** Asked while images are attached, and again on return, in case the model was changed elsewhere. */
export function useVision(projectId: string, wanted: boolean) {
  const [vision, setVision] = useState<Vision>();
  useEffect(() => {
    if (!wanted) return;
    const load = async () => {
      const response = await fetch(`/api/projects/${projectId}/vision`).catch(() => null);
      if (response?.ok) setVision((await response.json()) as Vision);
    };
    void load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [projectId, wanted]);
  return wanted ? vision : undefined;
}

/** What is about to be sent, what it costs, and whether the model can see it. */
export function AttachmentTray({ projectId, images, vision, problem, busy, onRemove }: {
  projectId: string; images: Attachment[]; vision?: Vision; problem: string; busy: boolean;
  onRemove: (key: string) => void;
}) {
  const tr = useT();
  if (!images.length && !problem && !busy) return null;
  const tokens = images.reduce((total, image) => total + imageTokens(image), 0);
  const settings = <Link className="underline" href={`/projects/${projectId}/settings`}><T k="project settings" /></Link>;
  return (
    <div className="w-full space-y-1 text-xs">
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-3 pt-2 pr-2" aria-label={tr("Attached images")}>
          {images.map((image) => (
            <li key={image.key} className="relative">
              <Thumbnail src={image.url} name={image.name} />
              <button type="button" aria-label={tr("Remove {name}", { name: image.name })} onClick={() => onRemove(image.key)}
                className="group absolute -top-3 -right-3 flex size-11 items-center justify-center rounded-full focus-visible:outline-none sm:size-8 sm:-top-2 sm:-right-2">
                {/* The target is larger than the mark, for fingers. */}
                <span className="bg-popover group-focus-visible:ring-ring flex size-6 items-center justify-center rounded-full border shadow group-focus-visible:ring-2">
                  <X className="size-3.5" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {busy && <p role="status" className="text-muted-foreground"><T k="Preparing image…" /></p>}
      {problem && <p role="alert" className="text-destructive">{tr(problem)}</p>}
      {images.length > 0 && (vision?.sees === false ? (
        <p role="alert" className="text-destructive">
          <T k="{agent} uses {model}, which can’t see images. Choose a model that can in {settings}, or remove the images." v={{ agent: vision.agent, model: vision.model, settings: settings }} />
        </p>
      ) : (
        <p className="text-muted-foreground">
          <T k="About {a0} tokens per model step, during this run only.{a1}" v={{ a0: tokens.toLocaleString("en"), a1: vision?.sees === null && tr(" Plenum can’t tell whether {model} sees images; if not, the run may fail.", { model: vision.model }) }} />
        </p>
      ))}
    </div>
  );
}
