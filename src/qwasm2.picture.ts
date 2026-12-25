import type { Qwasm2Aspect, Qwasm2Renderer, Qwasm2Resolution } from './qwasm2.options.js';

/** What Quake II takes (`web_set_size`). */
const LIMITS = { minWidth: 320, minHeight: 200, maxWidth: 4096, maxHeight: 4096 } as const;
/** The most `auto` asks for: 1080 lines take the processor twice the time of 720. */
const AUTO_LINES: Readonly<Record<Qwasm2Renderer, number>> = { gles3: 1440, soft: 720 };
/** A window narrower than 5:4 (a phone held upright) gets bars instead of a slit. */
const NARROWEST = 5 / 4;

export interface Qwasm2Picture {
  /** The canvas on the page. */
  cssWidth: number;
  cssHeight: number;
  /** The picture Quake II draws. */
  width: number;
  height: number;
}

/** The largest picture of a shape that fits a box, and how many pixels to draw it with. */
export function pictureSize(
  box: { width: number; height: number },
  pixelRatio: number,
  aspect: Qwasm2Aspect,
  resolution: Qwasm2Resolution,
  renderer: Qwasm2Renderer = 'gles3',
): Qwasm2Picture {
  const boxWidth = Math.max(1, box.width);
  const boxHeight = Math.max(1, box.height);
  const ratio =
    aspect === '4:3' ? 4 / 3
    : aspect === '16:9' ? 16 / 9
    : Math.min(Math.max(boxWidth / boxHeight, NARROWEST), LIMITS.maxWidth / LIMITS.minHeight);
  const cssHeight = Math.min(boxHeight, boxWidth / ratio);

  const device = cssHeight * pixelRatio;
  const wanted = resolution === 'auto' ? Math.min(device, AUTO_LINES[renderer]) : resolution === 'native' ? device : resolution;
  const lines = Math.max(
    Math.min(wanted, LIMITS.maxHeight, LIMITS.maxWidth / ratio),
    LIMITS.minHeight,
    LIMITS.minWidth / ratio,
  );
  return {
    cssWidth: Math.round(cssHeight * ratio),
    cssHeight: Math.round(cssHeight),
    width: Math.min(LIMITS.maxWidth, Math.max(LIMITS.minWidth, Math.round((lines * ratio) / 8) * 8)),
    height: Math.round(lines),
  };
}
