"use client";

import { useId, useRef, useState } from "react";
import { Alert, Button, SpinnerIcon, XIcon, buttonStyles, cn } from "@/components/ui";
import { ImageCropper, type CropOptions } from "./image-cropper";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

export type UploadedImage = { assetId: string; url: string } | null;
type Start = (file: { contentType: string; byteSize: number }) => Promise<{ error?: string; assetId?: string; uploadUrl?: string }>;
type Finish = (assetId: string) => Promise<{ error?: string; assetId?: string; url?: string }>;

/**
 * An uploaded image (item photo, logo). The browser uploads straight to Storage with a
 * one-time link from the server, which then checks and cleans the file (ADR-021). The form
 * only submits the asset id, in a hidden input called `name`.
 */
export function ImageUploadField({
  name, initial, start, finish, noun, alt, hint, fit = "cover", preview = "square", crop, error: fieldError, onBusyChange, onChange,
}: {
  name: string;
  initial: UploadedImage;
  start: Start;
  finish: Finish;
  /** "photo" or "logo": used in the button labels. */
  noun: string;
  alt: string;
  hint: string;
  fit?: "cover" | "contain";
  /** Shape of the thumbnail: square, or wide for banners. */
  preview?: "square" | "wide";
  /** When set, a chosen file opens the cropper first, and only the cropped part is uploaded. */
  crop?: CropOptions;
  error?: string;
  onBusyChange?: (busy: boolean) => void;
  onChange?: (image: UploadedImage) => void;
}) {
  const [image, setImage] = useState<UploadedImage>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropping, setCropping] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const setWorking = (value: boolean) => {
    setBusy(value);
    onBusyChange?.(value);
  };
  const choose = (next: UploadedImage) => {
    setImage(next);
    onChange?.(next);
  };

  const clearInput = () => {
    if (input.current) input.current.value = ""; // allow picking the same file again
  };

  /** A chosen file: checked, then cropped first if this field crops. */
  function chosen(file: File) {
    setError(null);
    // Quick checks for a friendly message; the server checks the real bytes after upload.
    if (!TYPES.includes(file.type)) {
      clearInput();
      return setError("Use a JPEG, PNG or WebP photo.");
    }
    // A big original is fine when it will be cropped: only the smaller cropped file is sent.
    if (!crop && file.size > MAX_BYTES) {
      clearInput();
      return setError("The photo is larger than 5 MB.");
    }
    if (crop) return setCropping(file);
    void upload(file);
  }

  async function upload(file: File) {
    setError(null);
    setWorking(true);
    try {
      const begun = await start({ contentType: file.type, byteSize: file.size });
      if (begun.error || !begun.uploadUrl || !begun.assetId) return setError(begun.error ?? "The upload couldn't start. Try again.");
      const put = await fetch(begun.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } }).catch(() => null);
      if (!put?.ok) return setError("The upload didn't go through. Check your connection and try again.");
      const done = await finish(begun.assetId);
      if (done.error || !done.assetId || !done.url) return setError(done.error ?? "The photo couldn't be checked. Try again.");
      choose({ assetId: done.assetId, url: done.url });
    } finally {
      setWorking(false);
      clearInput();
    }
  }

  return (
    <div className="space-y-3">
      <input type="hidden" name={name} value={image?.assetId ?? ""} />
      {(error || fieldError) && <Alert tone="danger" role="alert">{error ?? fieldError}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className={cn(
          "grid shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-subtle",
          preview === "wide" ? "aspect-[2/1] w-56" : "size-28",
        )}>
          {image ? (
            // A plain <img>: the link is short-lived and signed, so it can't go through image optimization.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image.url} alt={alt} className={cn("size-full", fit === "cover" ? "object-cover" : "object-contain p-2")} />
          ) : (
            <span className="px-2 text-center text-xs text-ink-faint">No {noun}</span>
          )}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={inputId}
              className={cn(buttonStyles({ variant: "secondary", size: "sm" }), "cursor-pointer", busy && "pointer-events-none opacity-60")}
            >
              {busy && <SpinnerIcon />}
              {busy ? "Uploading…" : image ? `Replace ${noun}` : `Upload ${noun}`}
            </label>
            <input
              ref={input}
              id={inputId}
              type="file"
              accept={TYPES.join(",")}
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) chosen(file);
              }}
            />
            {image && !busy && (
              <Button size="sm" variant="ghost" onClick={() => choose(null)}>
                <XIcon /> Remove {noun}
              </Button>
            )}
          </div>
          <p className="text-xs text-ink-faint">{hint}</p>
        </div>
      </div>
      {cropping && crop && (
        <ImageCropper
          file={cropping}
          options={crop}
          title={`Crop ${noun}`}
          onCancel={() => {
            setCropping(null);
            clearInput();
          }}
          onDone={(file) => {
            setCropping(null);
            void upload(file);
          }}
        />
      )}
    </div>
  );
}
