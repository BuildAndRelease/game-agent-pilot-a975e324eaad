import { GameAssets } from "../../platform/game-assets";

export const GAME_ICON_ASSET_ID = "730d405838fae9d5f5e27805e529a5bc";

const FALLBACK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<rect width="128" height="128" rx="28" fill="#102e25"/>
<path d="M64 14 L106 30 V62 C106 88 88 106 64 116 C40 106 22 88 22 62 V30 Z" fill="#1f5a47" stroke="#ffd66b" stroke-width="6"/>
<path d="M64 32 L84 84 H44 Z" fill="#ffd66b"/>
<rect x="57" y="66" width="14" height="26" rx="3" fill="#e9c86f"/>
<circle cx="64" cy="54" r="7" fill="#102e25"/>
<path d="M30 98 H98" stroke="#6fc59c" stroke-width="5" stroke-linecap="round"/>
</svg>`;

/** Programmatically drawn vector fallback, used when the bitmap icon cannot load. */
export const FALLBACK_ICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(FALLBACK_SVG)}`;

export interface ResolvedIcon {
  src: string;
  fallback: boolean;
}

function probeImage(src: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(false);
      return;
    }
    const image = new Image();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(ok);
    };
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    image.decoding = "async";
    image.src = src;
  });
}

/**
 * Resolve the uploaded tower-defense icon through GameAssets.
 * Falls back to the built-in vector icon when the manifest or bitmap is unavailable.
 */
export async function resolveGameIcon(): Promise<ResolvedIcon> {
  try {
    const url = GameAssets.url(GAME_ICON_ASSET_ID);
    if (url && (await probeImage(url, 6000))) {
      return { src: url, fallback: false };
    }
  } catch {
    // Unknown asset or manifest failure: use the vector fallback.
  }
  return { src: FALLBACK_ICON_DATA_URL, fallback: true };
}

/** Point an <img> at the icon and guarantee the vector fallback on error. */
export function bindIconImage(image: HTMLImageElement | null, src: string) {
  if (!image) return;
  image.onerror = () => {
    if (image.dataset.iconFallback === "1") return;
    image.dataset.iconFallback = "1";
    image.src = FALLBACK_ICON_DATA_URL;
  };
  image.dataset.iconFallback = src === FALLBACK_ICON_DATA_URL ? "1" : "0";
  image.src = src;
}
