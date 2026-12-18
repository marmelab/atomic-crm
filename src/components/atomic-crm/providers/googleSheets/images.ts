import { MAX_CELL_LENGTH } from "./serialization";

// Leaves room in the cell for the JSON around the image, e.g. a logo's title
const MAX_IMAGE_LENGTH = MAX_CELL_LENGTH - 10_000;
const MAX_SIDE = 512;

/**
 * Downscales the images stored as data URLs (logos, avatars) that don't fit in
 * a spreadsheet cell, wherever they are in the record. The app shows them as
 * thumbnails: a few hundred pixels are enough.
 */
export const fitImagesInCells = async <T>(value: T): Promise<T> => {
  if (typeof value === "string") {
    // An image the browser can't read is kept: the record saves if it fits in
    // the cell, and fails with the "too large" error otherwise
    return (
      value.startsWith("data:image/") && value.length > MAX_IMAGE_LENGTH
        ? await downscale(value).catch(() => value)
        : value
    ) as T;
  }
  if (Array.isArray(value)) {
    return (await Promise.all(value.map(fitImagesInCells))) as T;
  }
  // Plain objects only: a File, for instance, is kept as it is
  if (value != null && Object.getPrototypeOf(value) === Object.prototype) {
    const entries = await Promise.all(
      Object.entries(value).map(async ([key, child]) => [
        key,
        await fitImagesInCells(child),
      ]),
    );
    return Object.fromEntries(entries) as T;
  }
  return value;
};

const downscale = async (dataUrl: string): Promise<string> => {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  // In case a browser gives no natural size (Chrome and Firefox give 300x150
  // to an SVG without dimensions)
  const width = image.naturalWidth || MAX_SIDE;
  const height = image.naturalHeight || MAX_SIDE;
  let scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  let result: string;
  do {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas
      .getContext("2d")!
      .drawImage(image, 0, 0, canvas.width, canvas.height);
    // WebP keeps the transparency of logos. A browser that can't encode it
    // falls back to PNG, which is larger: the loop just shrinks it further.
    result = canvas.toDataURL("image/webp", 0.9);
    scale *= 0.75;
  } while (result.length > MAX_IMAGE_LENGTH);
  return result;
};
