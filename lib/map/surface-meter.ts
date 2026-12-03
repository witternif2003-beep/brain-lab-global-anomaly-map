/**
 * Drawing-surface meter: every canvas a page draws into holds a pixel buffer outside any texture, buffer or renderbuffer the
 * WebGL meter (lib/map/vram-meter.ts) counts. The GPU ledger already models the map, deck.gl marker and traffic canvases; this
 * meter adds the rest (the offscreen sky photo, probe contexts, on-page 2D canvases), so the ledger total is nearer what iOS
 * counts against the tab. Sizes are modelled from width, height and context attributes, not read from the driver.
 */
import { contextDrawingBufferBytes } from './vram-budget';

type Surface = HTMLCanvasElement | OffscreenCanvas;
type Kind = 'webgl' | '2d';
export interface SurfaceInfo { width: number; height: number; kind: Kind; antialias?: boolean; preserveDrawingBuffer?: boolean; lost?: boolean; attached: boolean }

/** Bytes one surface holds: a WebGL default framebuffer per its attributes, or RGBA8 for a 2D canvas. Lost or detached surfaces hold nothing. */
export function surfaceInfoBytes(s: SurfaceInfo): number {
  if (s.lost || !s.attached || s.width <= 0 || s.height <= 0) return 0;
  return s.kind === 'webgl' ? contextDrawingBufferBytes(s.width, s.height, { antialias: !!s.antialias, preserveDrawingBuffer: !!s.preserveDrawingBuffer }) : s.width * s.height * 4;
}

/** Below this many pixels a 2D canvas is a scratch icon or label, not worth counting. */
export const MIN_2D_PIXELS = 256 * 256;

const refs: WeakRef<Surface>[] = [];
const kinds = new WeakMap<Surface, { kind: Kind; ctx: unknown }>();
let installed = false;

function track(proto: { getContext: (...a: unknown[]) => unknown } | undefined): void {
  const orig = proto?.getContext;
  if (!proto || typeof orig !== 'function') return;
  proto.getContext = function (this: Surface, ...args: unknown[]) {
    const ctx = orig.apply(this, args);
    try {
      const type = String(args[0]);
      const kind: Kind | null = type === '2d' ? '2d' : type.startsWith('webgl') || type === 'experimental-webgl' ? 'webgl' : null;
      if (ctx && kind && !kinds.has(this)) {
        kinds.set(this, { kind, ctx });
        refs.push(new WeakRef(this));
      }
    } catch { /* metering never breaks rendering */ }
    return ctx;
  };
}

/** Installs once per page; canvases given a context afterwards are tracked. Safe during SSR. */
export function installSurfaceMeter(): void {
  if (installed || typeof window === 'undefined' || typeof WeakRef === 'undefined') return;
  installed = true;
  if (typeof HTMLCanvasElement !== 'undefined') track(HTMLCanvasElement.prototype as never);
  if (typeof OffscreenCanvas !== 'undefined') track(OffscreenCanvas.prototype as never);
}

function info(c: Surface): SurfaceInfo | null {
  const k = kinds.get(c);
  if (!k) return null;
  const attached = typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement ? c.isConnected : true;
  if (k.kind === '2d') return { kind: '2d', width: c.width, height: c.height, attached: attached && c.width * c.height >= MIN_2D_PIXELS };
  const gl = k.ctx as WebGLRenderingContext;
  const a = gl.getContextAttributes?.();
  return { kind: 'webgl', width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, antialias: a?.antialias, preserveDrawingBuffer: a?.preserveDrawingBuffer, lost: gl.isContextLost?.() ?? false, attached: true };
}

/**
 * Modelled bytes of every tracked surface except `exclude` (canvases the caller already counts). WebGL contexts count until lost or
 * collected (the sky photo draws into a canvas that is never attached); 2D canvases count only while on the page.
 */
export function otherSurfaceBytes(exclude: (Surface | null | undefined)[]): number {
  const skip = new Set(exclude.filter(Boolean));
  let total = 0;
  for (let i = refs.length - 1; i >= 0; i--) {
    const c = refs[i].deref();
    if (!c) { refs.splice(i, 1); continue; }
    if (skip.has(c)) continue;
    const s = info(c);
    if (s) total += surfaceInfoBytes(s);
  }
  return total;
}
