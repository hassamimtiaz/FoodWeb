"use client";

import { ImageUploadField, type UploadedImage } from "../../../../_components/image-upload-field";
import { finishPhotoUploadAction, startPhotoUploadAction } from "../actions";

export type PhotoValue = UploadedImage;

/** The item's photo (ADR-021). The form submits only the asset id, as `imageAssetId`. */
export function PhotoField({ tenantId, initial, error, onBusyChange }: {
  tenantId: string; initial: PhotoValue; error?: string; onBusyChange: (busy: boolean) => void;
}) {
  return (
    <ImageUploadField
      name="imageAssetId"
      initial={initial}
      start={(file) => startPhotoUploadAction(tenantId, file)}
      finish={(assetId) => finishPhotoUploadAction(tenantId, assetId)}
      noun="photo"
      alt="Item photo"
      hint="JPEG, PNG or WebP, at least 200 × 200 pixels. You'll crop it to a square before it uploads."
      crop={{ shapes: [{ label: "Square", ratio: 1 }], minWidth: 200, minHeight: 200, maxOutput: 1600, format: "jpeg" }}
      error={error}
      onBusyChange={onBusyChange}
    />
  );
}
