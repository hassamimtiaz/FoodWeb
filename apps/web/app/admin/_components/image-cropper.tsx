"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Alert, Button, Dialog, cn } from "@/components/ui";

/** A crop shape staff can pick; `ratio` is width ÷ height, null for any shape. */
export type CropShape = { label: string; ratio: number | null };

export type CropOptions = {
  shapes: CropShape[];
  /** Smallest crop, in the original image's pixels (the server checks again). */
  minWidth: number;
  minHeight: number;
  /** Longest side of the cropped file. */
  maxOutput: number;
  /** PNG keeps see-through backgrounds (logos); JPEG keeps photos small. */
  format: "png" | "jpeg";
};

type Rect = { x: number; y: number; w: number; h: number };
type Corner = "nw" | "ne" | "sw" | "se";
type Drag = { kind: "move" } | { kind: "resize"; corner: Corner };
const MAX_BYTES = 5 * 1024 * 1024;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The biggest centred rectangle of this shape inside the image. */
function fullRect(W: number, H: number, ratio: number | null): Rect {
  if (!ratio) return { x: 0, y: 0, w: W, h: H };
  const w = Math.min(W, H * ratio);
  const h = w / ratio;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

/**
 * Lets staff choose the part of an image to upload, before it leaves the browser. Drag the
 * frame to move it and its corners to resize it; with the frame focused, arrow keys move it
 * and Shift + arrow keys resize it. The cropped image is drawn on a canvas, so nothing but
 * pixels is sent, and the server still checks and re-encodes it (ADR-021).
 */
export function ImageCropper({ file, options, title, onCancel, onDone }: {
  file: File;
  options: CropOptions;
  title: string;
  onCancel: () => void;
  onDone: (cropped: File) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  const [shape, setShape] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: Drag; start: Rect; px: number; py: number; scale: number } | null>(null);

  // The file's local address, made and freed here: React runs effects twice in development,
  // so an address made during render would be freed before the image loads.
  useEffect(() => {
    const local = URL.createObjectURL(file);
    let live = true;
    void Promise.resolve().then(() => live && setUrl(local));
    return () => {
      live = false;
      URL.revokeObjectURL(local);
    };
  }, [file]);

  const ratio = options.shapes[shape]?.ratio ?? null;
  const tooSmallImage = size !== null && (size.W < options.minWidth || size.H < options.minHeight);
  const tooSmallCrop = rect !== null && (Math.round(rect.w) < options.minWidth || Math.round(rect.h) < options.minHeight);

  const pickShape = (index: number) => {
    setShape(index);
    if (size) setRect(fullRect(size.W, size.H, options.shapes[index]?.ratio ?? null));
  };

  /** Resizes from a corner, keeping the opposite corner still and the shape's ratio. */
  function resize(start: Rect, corner: Corner, dx: number, dy: number, W: number, H: number): Rect {
    const left = corner === "nw" || corner === "sw";
    const top = corner === "nw" || corner === "ne";
    const ax = left ? start.x + start.w : start.x; // the anchor corner
    const ay = top ? start.y + start.h : start.y;
    const maxW = left ? ax : W - ax;
    const maxH = top ? ay : H - ay;
    const floor = 16;
    let w = clamp(start.w + (left ? -dx : dx), floor, maxW);
    let h = clamp(start.h + (top ? -dy : dy), floor, maxH);
    if (ratio) {
      // Follow whichever side moved more, then fit both inside the image.
      if (Math.abs(dx) >= Math.abs(dy)) h = w / ratio; else w = h * ratio;
      if (h > maxH) { h = maxH; w = h * ratio; }
      if (w > maxW) { w = maxW; h = w / ratio; }
    }
    return { x: left ? ax - w : ax, y: top ? ay - h : ay, w, h };
  }

  const startDrag = (e: PointerEvent<HTMLElement>, mode: Drag) => {
    if (!rect || !size || !frame.current) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const scale = size.W / frame.current.getBoundingClientRect().width; // image pixels per screen pixel
    drag.current = { mode, start: rect, px: e.clientX, py: e.clientY, scale };
  };
  const onMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || !size) return;
    const dx = (e.clientX - d.px) * d.scale;
    const dy = (e.clientY - d.py) * d.scale;
    if (d.mode.kind === "move") {
      setRect({ ...d.start, x: clamp(d.start.x + dx, 0, size.W - d.start.w), y: clamp(d.start.y + dy, 0, size.H - d.start.h) });
    } else {
      setRect(resize(d.start, d.mode.corner, dx, dy, size.W, size.H));
    }
  };
  const endDrag = () => { drag.current = null; };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!rect || !size) return;
    const step = Math.max(1, Math.round(Math.min(size.W, size.H) / 50));
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    setRect(e.shiftKey
      ? resize(rect, "se", dx, dy, size.W, size.H)
      : { ...rect, x: clamp(rect.x + dx, 0, size.W - rect.w), y: clamp(rect.y + dy, 0, size.H - rect.h) });
  };

  async function confirm() {
    if (!rect || !img.current) return;
    setWorking(true);
    setError(null);
    try {
      const scale = Math.min(1, options.maxOutput / Math.max(rect.w, rect.h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(rect.w * scale));
      canvas.height = Math.max(1, Math.round(rect.h * scale));
      const g = canvas.getContext("2d");
      if (!g) throw new Error("no canvas");
      if (options.format === "jpeg") {
        g.fillStyle = "white"; // JPEG has no see-through pixels
        g.fillRect(0, 0, canvas.width, canvas.height);
      }
      g.imageSmoothingQuality = "high";
      g.drawImage(img.current, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
      const encode = (type: string, quality?: number) =>
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
      const type = options.format === "png" ? "image/png" : "image/jpeg";
      let blob = await encode(type, 0.9);
      if (blob && blob.size > MAX_BYTES) blob = await encode("image/jpeg", 0.85);
      if (!blob || blob.size > MAX_BYTES) throw new Error("too big");
      const ext = blob.type === "image/png" ? "png" : "jpg";
      onDone(new File([blob], `cropped.${ext}`, { type: blob.type }));
    } catch {
      setError("This image couldn't be cropped. Try another file.");
      setWorking(false);
    }
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <Dialog open onClose={onCancel} title={title} description="Drag the frame to choose what to keep. Drag its corners to resize it." className="max-w-2xl">
      <div className="space-y-4">
        {options.shapes.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Shape">
            {options.shapes.map((s, i) => (
              <Button key={s.label} size="sm" variant={i === shape ? "primary" : "secondary"} aria-pressed={i === shape} onClick={() => pickShape(i)}>
                {s.label}
              </Button>
            ))}
          </div>
        )}

        <div className="grid place-items-center rounded-control bg-subtle p-2">
          <div ref={frame} className="relative inline-block max-w-full touch-none overflow-hidden select-none"
            onPointerMove={onMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
            {url && (
            // eslint-disable-next-line @next/next/no-img-element -- a local file, never sent to Next
            <img
              ref={img}
              src={url}
              alt=""
              draggable={false}
              className="block max-h-[55vh] w-auto max-w-full"
              onLoad={(e) => {
                const { naturalWidth: W, naturalHeight: H } = e.currentTarget;
                setSize({ W, H });
                setRect(fullRect(W, H, ratio));
              }}
              onError={() => setError("This file couldn't be opened as an image. Use a JPEG, PNG or WebP.")}
            />
            )}
            {rect && size && (
              <div
                role="group"
                tabIndex={0}
                aria-roledescription="crop frame"
                aria-label={`Crop frame, ${Math.round(rect.w)} × ${Math.round(rect.h)} pixels. Arrow keys move it, Shift and arrow keys resize it.`}
                onKeyDown={onKey}
                onPointerDown={(e) => startDrag(e, { kind: "move" })}
                className="absolute cursor-move border-2 border-surface outline-none focus-visible:ring-4 focus-visible:ring-accent/50"
                style={{
                  left: pct(rect.x, size.W), top: pct(rect.y, size.H), width: pct(rect.w, size.W), height: pct(rect.h, size.H),
                  boxShadow: "0 0 0 9999px var(--backdrop)",
                }}
              >
                {(["nw", "ne", "sw", "se"] as const).map((c) => (
                  <span
                    key={c}
                    aria-hidden="true"
                    onPointerDown={(e) => startDrag(e, { kind: "resize", corner: c })}
                    className={cn(
                      "absolute size-4 border-2 border-accent bg-surface",
                      c[0] === "n" ? "-top-2" : "-bottom-2",
                      c[1] === "w" ? "-left-2" : "-right-2",
                      (c === "ne" || c === "sw") ? "cursor-nesw-resize" : "cursor-nwse-resize",
                    )}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        {error && <Alert tone="danger" role="alert">{error}</Alert>}
        {tooSmallImage && (
          <Alert tone="danger" role="alert">
            This image is too small. Use one at least {options.minWidth} × {options.minHeight} pixels.
          </Alert>
        )}
        {!tooSmallImage && tooSmallCrop && (
          <Alert tone="warning" role="status">
            Make the frame bigger: it needs to cover at least {options.minWidth} × {options.minHeight} pixels of the image.
          </Alert>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-faint">{rect ? `${Math.round(rect.w)} × ${Math.round(rect.h)} pixels selected` : "Loading…"}</p>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button onClick={() => void confirm()} disabled={!rect || working || tooSmallImage || tooSmallCrop}>
              {working ? "Cropping…" : "Crop and upload"}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
