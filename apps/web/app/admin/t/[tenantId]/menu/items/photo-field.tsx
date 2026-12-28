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
      hint="JPEG, PNG or WebP, up to 5 MB, at least 200 × 200 pixels. Square photos look best."
      error={error}
      onBusyChange={onBusyChange}
    />
  );
}
