import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { checkAndCleanImage, MIN_SIDE, sniffImageType } from "./image";

const make = (width: number, height: number, format: "png" | "jpeg" | "webp" = "png") =>
  sharp({ create: { width, height, channels: 3, background: { r: 240, g: 140, b: 20 } } })[format]().toBuffer();

describe("sniffImageType", () => {
  it("reads the real format from the bytes", async () => {
    expect(sniffImageType(await make(10, 10, "png"))).toBe("image/png");
    expect(sniffImageType(await make(10, 10, "jpeg"))).toBe("image/jpeg");
    expect(sniffImageType(await make(10, 10, "webp"))).toBe("image/webp");
  });

  it.each([
    ["SVG", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    ["HTML", "<!doctype html><script>alert(1)</script>"],
    ["PDF", "%PDF-1.7"],
    ["empty", ""],
  ])("refuses %s", (_, text) => expect(sniffImageType(Buffer.from(text))).toBeNull());
});

describe("checkAndCleanImage", () => {
  it("re-encodes to WebP, at most 1600 px, never enlarging", async () => {
    const big = await checkAndCleanImage(await make(3200, 1600, "jpeg"));
    expect(big.ok && [big.image.width, big.image.height]).toEqual([1600, 800]);
    expect(big.ok && sniffImageType(big.image.bytes)).toBe("image/webp");
    expect(big.ok && big.image.checksum).toMatch(/^[0-9a-f]{64}$/);

    const small = await checkAndCleanImage(await make(400, 300));
    expect(small.ok && [small.image.width, small.image.height]).toEqual([400, 300]);
  });

  it("drops metadata such as camera details and location", async () => {
    const withExif = await sharp(await make(400, 400, "jpeg"))
      .withExif({ IFD0: { Copyright: "Secret Owner", Make: "PhoneCo" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const cleaned = await checkAndCleanImage(withExif);
    expect(cleaned.ok).toBe(true);
    if (cleaned.ok) {
      expect((await sharp(cleaned.image.bytes).metadata()).exif).toBeUndefined();
      expect(cleaned.image.bytes.includes(Buffer.from("Secret Owner"))).toBe(false);
    }
  });

  it.each([
    ["a script renamed .jpg", () => Promise.resolve(Buffer.from("<script>alert(1)</script>")), "Use a JPEG, PNG or WebP photo."],
    ["a too-small photo", () => make(100, 400), "Use a photo at least 200 × 200 pixels."],
    ["a too-large photo", () => make(6001, 300), "Use a photo at most 6000 pixels on each side."],
    ["a broken file with a real header", async () => (await make(400, 400, "png")).subarray(0, 60),
      "This photo couldn't be read. Try saving it again as JPEG or PNG."],
  ])("refuses %s", async (_, file, reason) => {
    expect(await checkAndCleanImage(await file())).toEqual({ ok: false, reason });
  });

  it("refuses files over 5 MB before decoding them", async () => {
    const huge = Buffer.concat([await make(400, 400), Buffer.alloc(5 * 1024 * 1024)]);
    expect(await checkAndCleanImage(huge)).toEqual({ ok: false, reason: "The photo is larger than 5 MB." });
  });

  it("lets logos be smaller than menu photos", async () => {
    const small = await make(120, 64);
    expect(await checkAndCleanImage(small)).toEqual({ ok: false, reason: "Use a photo at least 200 × 200 pixels." });
    const logo = await checkAndCleanImage(small, MIN_SIDE.logo);
    expect(logo.ok && [logo.image.width, logo.image.height]).toEqual([120, 64]);
    expect(await checkAndCleanImage(await make(120, 63), MIN_SIDE.logo)).toEqual({ ok: false, reason: "Use a photo at least 64 × 64 pixels." });
  });

  it("keeps transparency, so logos stay see-through", async () => {
    const clear = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const r = await checkAndCleanImage(clear, MIN_SIDE.logo);
    expect(r.ok && (await sharp(r.image.bytes).metadata()).hasAlpha).toBe(true);
  });
});
