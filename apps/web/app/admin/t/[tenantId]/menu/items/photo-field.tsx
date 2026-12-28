"use client";

import { useId, useRef, useState } from "react";
import { Alert, Button, SpinnerIcon, XIcon, buttonStyles, cn } from "@/components/ui";
import { finishPhotoUploadAction, startPhotoUploadAction } from "../actions";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

export type PhotoValue = { assetId: string; url: string } | null;

/**
 * The item's photo. Uploading goes straight to Storage with a one-time link from the server,
 * which then checks and cleans the file (ADR-021). The form only submits the asset id.
 */
export function PhotoField({ tenantId, initial, error: fieldError, onBusyChange }: {
  tenantId: string; initial: PhotoValue; error?: string; onBusyChange: (busy: boolean) => void;
}) {
  const [photo, setPhoto] = useState<PhotoValue>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();

  const setWorking = (value: boolean) => {
    setBusy(value);
    onBusyChange(value);
  };

  async function upload(file: File) {
    setError(null);
    // Quick checks for a friendly message; the server checks the real bytes after upload.
    if (!TYPES.includes(file.type)) return setError("Use a JPEG, PNG or WebP photo.");
    if (file.size > MAX_BYTES) return setError("The photo is larger than 5 MB.");
    setWorking(true);
    try {
      const start = await startPhotoUploadAction(tenantId, { contentType: file.type, byteSize: file.size });
      if (start.error || !start.uploadUrl || !start.assetId) return setError(start.error ?? "The upload couldn't start. Try again.");
      const put = await fetch(start.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type } }).catch(() => null);
      if (!put?.ok) return setError("The upload didn't go through. Check your connection and try again.");
      const done = await finishPhotoUploadAction(tenantId, start.assetId);
      if (done.error || !done.assetId || !done.url) return setError(done.error ?? "The photo couldn't be checked. Try again.");
      setPhoto({ assetId: done.assetId, url: done.url });
    } finally {
      setWorking(false);
      if (input.current) input.current.value = ""; // allow picking the same file again
    }
  }

  return (
    <div className="space-y-3">
      <input type="hidden" name="imageAssetId" value={photo?.assetId ?? ""} />
      {(error || fieldError) && <Alert tone="danger" role="alert">{error ?? fieldError}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid size-28 shrink-0 place-items-center overflow-hidden rounded-control border border-line bg-subtle">
          {photo ? (
            // A plain <img>: the link is short-lived and signed, so it can't go through image optimization.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo.url} alt="Item photo" className="size-full object-cover" />
          ) : (
            <span className="px-2 text-center text-xs text-ink-faint">No photo</span>
          )}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={inputId}
              className={cn(buttonStyles({ variant: "secondary", size: "sm" }), "cursor-pointer", busy && "pointer-events-none opacity-60")}
            >
              {busy && <SpinnerIcon />}
              {busy ? "Uploading…" : photo ? "Replace photo" : "Upload photo"}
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
            {photo && !busy && (
              <Button size="sm" variant="ghost" onClick={() => setPhoto(null)}>
                <XIcon /> Remove photo
              </Button>
            )}
          </div>
          <p className="text-xs text-ink-faint">JPEG, PNG or WebP, up to 5 MB, at least 200 × 200 pixels. Square photos look best.</p>
        </div>
      </div>
    </div>
  );
}
