import "server-only";
import sharp from "sharp";

export const IMAGE_MAX_BYTES = 1_200_000;

export async function cleanJpeg(data: Buffer) {
  // The browser normally resizes first. Enforce limits independently and strip EXIF/GPS.
  if (data.length > IMAGE_MAX_BYTES || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return null;
  try {
    const image = sharp(data, { limitInputPixels: 16_000_000, failOn: "warning" });
    if ((await image.metadata()).format !== "jpeg") return null;
    const jpeg = await image.rotate().resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 }).toBuffer();
    return jpeg.length <= IMAGE_MAX_BYTES ? jpeg : null;
  } catch { return null; }
}
