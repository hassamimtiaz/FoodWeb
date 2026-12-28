"use client";

import { useId, useRef, useState } from "react";
import { Alert, Button, SpinnerIcon, XIcon, buttonStyles, cn } from "@/components/ui";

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
  name, initial, start, finish, noun, alt, hint, fit = "cover", error: fieldError, onBusyChange, onChange,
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
  error?: string;
  onBusyChange?: (busy: boolean) => void;
  onChange?: (image: UploadedImage) => void;
}) {
  const [image, setImage] = useState<UploadedImage>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  async function upload(file: File) {
    setError(null);
    // Quick checks for a friendly message; the server checks the real bytes after upload.
    if (!TYPES.includes(file.type)) return setError("Use a JPEG, PNG or WebP photo.");
    if (file.size > MAX_BYTES) return setError("The photo is larger than 5 MB.");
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
      if (input.current) input.current.value = ""; // allow picking the same file again
    }
  }

  return (
    <div className="space-y-3">
      <input type="hidden" name={name} value={image?.assetId ?? ""} />
      {(error || fieldError) && <Alert tone="danger" role="alert">{error ?? fieldError}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-subtle">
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
                if (file) void upload(file);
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
    </div>
  );
}
