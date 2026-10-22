// A logo the owner picks, made small enough to live in a vault row and in every report page (src/lib/report/brand/brands.ts: at most MAX_LOGO_CHARS).
// Done in the browser: the picture is drawn into a canvas no bigger than the logo row prints at, and kept as a png (so a transparent logo stays transparent).
// svg is refused: a vector could carry script, and the report is a page with none.

import { MAX_LOGO_CHARS, validLogo } from "./brands";

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
/** The box a logo is fitted into, in pixels: the logo row prints it about 34 mm wide, so this is sharp on paper. */
const FIT = { w: 480, h: 160 };

export class LogoError extends Error {}

/** A file as a small data URI, or a LogoError saying why not. */
export async function logoFromFile(file: Blob & { name?: string }): Promise<string> {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) throw new LogoError("Use a png, jpeg, webp or gif picture of the logo (an svg is not accepted).");
  if (file.size > 10 * 1024 * 1024) throw new LogoError("That picture is over 10 MB. Use the logo file itself, not a photo of it.");
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new LogoError("That picture could not be read. Try saving it again as a png.");
  }
  try {
    for (const scale of [1, 0.75, 0.5, 0.35]) {
      const k = Math.min(1, (FIT.w * scale) / bmp.width, (FIT.h * scale) / bmp.height);
      const w = Math.max(1, Math.round(bmp.width * k));
      const h = Math.max(1, Math.round(bmp.height * k));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new LogoError("This browser can't resize pictures.");
      ctx.drawImage(bmp, 0, 0, w, h);
      const uri = canvas.toDataURL("image/png");
      if (validLogo(uri)) return uri;
    }
  } finally {
    bmp.close?.();
  }
  throw new LogoError(`That logo is too detailed to keep small (a logo can be about ${Math.round(MAX_LOGO_CHARS / 1400)} KB). Use a simpler or flatter version.`);
}
