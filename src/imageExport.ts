/**
 * Styled image export: the schematic composed onto a light, dark, transparent or
 * custom background, optionally with a title block (the user's own layout from
 * Export → Title Block…, or a full-width strip) and the company logo.
 *
 * The schematic itself is captured by captureSchematicToCanvas(); everything
 * else is drawn here with Canvas 2D, so preview and final export share one path.
 */
import type { ReactFlowInstance } from "@xyflow/react";
import { captureSchematicToCanvas, type SchematicCapture } from "./exportUtils";
import { computeCellRects, normalizeSizes, getFieldValue } from "./titleBlockLayout";
import type { TitleBlock, TitleBlockLayout } from "./types";

export type ImageBackground = "light" | "dark" | "transparent" | "custom";
export type ImageTitleBlockMode = "none" | "corner" | "band";

export interface ImageExportSettings {
  format: "png" | "jpg";
  background: ImageBackground;
  customColor: string;
  /** Colour scheme of the schematic itself (devices, cables, labels). */
  theme: "light" | "dark";
  scale: 1 | 2 | 3 | 4;
  titleBlock: ImageTitleBlockMode;
  /** Optional alternative logo used on dark output (data URL). */
  darkLogo: string;
  /** Extra margin around the drawing, CSS px. */
  margin: number;
}

export const DEFAULT_IMAGE_EXPORT_SETTINGS: ImageExportSettings = {
  format: "png",
  background: "dark",
  customColor: "#111111",
  theme: "dark",
  scale: 3,
  titleBlock: "band",
  darkLogo: "",
  margin: 40,
};

const SETTINGS_KEY = "easyschematic-image-export";

export function loadImageExportSettings(): ImageExportSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_IMAGE_EXPORT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* storage unavailable or corrupt */ }
  return { ...DEFAULT_IMAGE_EXPORT_SETTINGS };
}

export function saveImageExportSettings(s: ImageExportSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch { /* quota / private mode — settings just won't persist */ }
}

const BG_COLORS: Record<Exclude<ImageBackground, "custom" | "transparent">, string> = {
  light: "#ffffff",
  dark: "#0f172a",
};

export function backgroundColorFor(s: ImageExportSettings): string | null {
  if (s.background === "transparent") return s.format === "jpg" ? BG_COLORS[s.theme] : null;
  if (s.background === "custom") return s.customColor;
  return BG_COLORS[s.background];
}

interface Palette {
  fill: string;
  stroke: string;
  label: string;
  value: string;
  muted: string;
  dark: boolean;
}

const LIGHT_PALETTE: Palette = {
  fill: "#ffffff", stroke: "#646464", label: "#64748b", value: "#0f172a", muted: "#475569", dark: false,
};
const DARK_PALETTE: Palette = {
  fill: "#1e293b", stroke: "#475569", label: "#94a3b8", value: "#f1f5f9", muted: "#cbd5e1", dark: true,
};

function isDarkColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) < 0.3;
}

/** Title-block text colours were picked for white paper; flip their lightness on dark output. */
function adaptTextColor(hex: string, palette: Palette): string {
  if (!palette.dark) return hex;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return palette.value;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (l > 0.55) return hex; // already light
  const d = max - min;
  let h = 0;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const nl = Math.min(0.95, 1 - l * 0.85);
  return `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(nl * 100)}%)`;
}

const FONT_STACK: Record<string, string> = {
  "sans-serif": "Inter, system-ui, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  monospace: "'SFMono-Regular', Menlo, Consolas, monospace",
};

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawContained(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement,
  x: number, y: number, w: number, h: number, align: "left" | "center" = "center",
) {
  const nw = img.naturalWidth || w, nh = img.naturalHeight || h;
  const k = Math.min(w / nw, h / nh);
  const dw = nw * k, dh = nh * k;
  const dx = align === "left" ? x : x + (w - dw) / 2;
  ctx.drawImage(img, dx, y + (h - dh) / 2, dw, dh);
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

/** The user's configurable title block (same grid as the PDF), drawn at w×h px. */
function drawLayoutTitleBlock(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  tb: TitleBlock, layout: TitleBlockLayout, palette: Palette, logo: HTMLImageElement | null,
) {
  const ptToPx = w / (layout.widthIn * 72);
  const lw = Math.max(1, w / 400);
  ctx.save();
  ctx.fillStyle = palette.fill;
  ctx.strokeStyle = palette.stroke;
  ctx.lineWidth = lw;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x, y, w, h);

  // Grid lines (skipping the interiors of merged cells), as in pdfExport.drawTitleBlock
  const cols = normalizeSizes(layout.columns), rows = normalizeSizes(layout.rows);
  const colStarts = [0], rowStarts = [0];
  cols.forEach((c, i) => colStarts.push(colStarts[i] + c));
  rows.forEach((r, i) => rowStarts.push(rowStarts[i] + r));
  const skipH = new Set<string>(), skipV = new Set<string>();
  for (const c of layout.cells) {
    for (let r = c.row + 1; r < c.row + c.rowSpan; r++)
      for (let k = c.col; k < c.col + c.colSpan; k++) skipH.add(`${r},${k}`);
    for (let k = c.col + 1; k < c.col + c.colSpan; k++)
      for (let r = c.row; r < c.row + c.rowSpan; r++) skipV.add(`${k},${r}`);
  }
  ctx.beginPath();
  for (let ri = 1; ri < rows.length; ri++) {
    const ly = y + rowStarts[ri] * h;
    for (let c = 0; c < cols.length; c++) {
      if (skipH.has(`${ri},${c}`)) continue;
      ctx.moveTo(x + colStarts[c] * w, ly);
      ctx.lineTo(x + colStarts[c + 1] * w, ly);
    }
  }
  for (let ci = 1; ci < cols.length; ci++) {
    const lx = x + colStarts[ci] * w;
    for (let r = 0; r < rows.length; r++) {
      if (skipV.has(`${ci},${r}`)) continue;
      ctx.moveTo(lx, y + rowStarts[r] * h);
      ctx.lineTo(lx, y + rowStarts[r + 1] * h);
    }
  }
  ctx.stroke();

  const rects = computeCellRects(layout);
  const pad = 0.05 * 72 * ptToPx;
  for (const cell of layout.cells) {
    const r = rects.get(cell.id);
    if (!r) continue;
    const cx = x + r.x * w, cy = y + r.y * h, cw = r.w * w, ch = r.h * h;
    if (cell.content.type === "logo") {
      if (logo) drawContained(ctx, logo, cx + pad / 2, cy + pad / 2, cw - pad, ch - pad);
      continue;
    }
    let text = "";
    if (cell.content.type === "field") text = getFieldValue(tb, cell.content.field);
    else if (cell.content.type === "static") text = cell.content.text;
    else if (cell.content.type === "pageNumber") text = "1 / 1";
    if (!text) continue;
    ctx.font = `${cell.fontWeight === "bold" ? "700" : "400"} ${cell.fontSize * ptToPx}px ${FONT_STACK[cell.fontFamily] ?? FONT_STACK["sans-serif"]}`;
    ctx.fillStyle = adaptTextColor(cell.color, palette);
    ctx.textBaseline = "middle";
    ctx.textAlign = cell.align;
    const tx = cell.align === "center" ? cx + cw / 2 : cell.align === "right" ? cx + cw - pad : cx + pad;
    ctx.fillText(fitText(ctx, text, cw - pad * 2), tx, cy + ch / 2);
  }
  ctx.restore();
}

/** Full-width strip: logo | show name + drawing title | key facts. */
function drawBandTitleBlock(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  tb: TitleBlock, palette: Palette, logo: HTMLImageElement | null,
) {
  ctx.save();
  ctx.fillStyle = palette.fill;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = palette.stroke;
  ctx.lineWidth = Math.max(1, h / 80);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();

  const pad = h * 0.18;
  let cursor = x + pad;
  if (logo) {
    const lh = h - pad * 2;
    const lwMax = Math.min(w * 0.22, lh * 4);
    const k = Math.min(lwMax / (logo.naturalWidth || 1), lh / (logo.naturalHeight || 1));
    const dw = (logo.naturalWidth || 1) * k;
    drawContained(ctx, logo, cursor, y + pad, dw, lh, "left");
    cursor += dw + pad;
    ctx.beginPath();
    ctx.moveTo(cursor, y + pad * 0.7);
    ctx.lineTo(cursor, y + h - pad * 0.7);
    ctx.stroke();
    cursor += pad;
  }

  const facts: [string, string][] = [
    ["Venue", tb.venue], ["Date", tb.date], ["Designer", tb.designer],
    ["Engineer", tb.engineer], ["Revision", tb.revision],
    ...(tb.customFields ?? []).map((f) => [f.label, f.value] as [string, string]),
  ].filter(([, v]) => v && v.trim()) as [string, string][];
  const shownFacts = facts.slice(0, 6);
  const factCols = Math.ceil(shownFacts.length / 2);
  const factColW = Math.min(w * 0.16, h * 2.6);
  const factsW = factCols * factColW;
  const titleW = Math.max(h * 2, x + w - pad - factsW - cursor - (factCols ? pad : 0));

  const title = tb.showName || tb.drawingTitle || "";
  const subtitle = [tb.showName ? tb.drawingTitle : "", tb.company].filter(Boolean).join("  ·  ");
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  if (title) {
    ctx.font = `700 ${h * 0.3}px ${FONT_STACK["sans-serif"]}`;
    ctx.fillStyle = palette.value;
    ctx.fillText(fitText(ctx, title, titleW), cursor, subtitle ? y + h * 0.4 : y + h / 2);
  }
  if (subtitle) {
    ctx.font = `400 ${h * 0.17}px ${FONT_STACK["sans-serif"]}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(fitText(ctx, subtitle, titleW), cursor, title ? y + h * 0.7 : y + h / 2);
  }

  let fx = x + w - pad - factsW;
  for (let c = 0; c < factCols; c++) {
    for (let r = 0; r < 2; r++) {
      const f = shownFacts[c * 2 + r];
      if (!f) continue;
      const rowY = y + h * (r === 0 ? 0.3 : 0.7);
      ctx.font = `400 ${h * 0.12}px ${FONT_STACK["sans-serif"]}`;
      ctx.fillStyle = palette.label;
      ctx.fillText(f[0].toUpperCase(), fx, rowY - h * 0.08);
      ctx.font = `600 ${h * 0.15}px ${FONT_STACK["sans-serif"]}`;
      ctx.fillStyle = palette.value;
      ctx.fillText(fitText(ctx, f[1], factColW - pad), fx, rowY + h * 0.08);
    }
    fx += factColW;
  }
  ctx.restore();
}

export interface ComposeInput {
  capture: SchematicCapture;
  settings: ImageExportSettings;
  titleBlock: TitleBlock;
  layout: TitleBlockLayout;
}

/** Background + schematic + title block → final canvas. */
export async function composeExportImage({ capture, settings, titleBlock, layout }: ComposeInput): Promise<HTMLCanvasElement> {
  const k = capture.pixelRatio;
  const margin = Math.max(0, settings.margin) * k;
  const drawW = capture.canvas.width, drawH = capture.canvas.height;
  const innerW = drawW + margin * 2;

  const bg = backgroundColorFor(settings);
  const palette = settings.theme === "dark" || (bg !== null && isDarkColor(bg)) ? DARK_PALETTE : LIGHT_PALETTE;
  const logoSrc = palette.dark && settings.darkLogo ? settings.darkLogo : titleBlock.logo;
  const logo = settings.titleBlock === "none" ? null : await loadImage(logoSrc);

  // Title block geometry in raster pixels
  let tbW = 0, tbH = 0;
  if (settings.titleBlock === "corner") {
    tbW = Math.min(Math.max(innerW * 0.32, 320 * k), 760 * k, innerW - margin);
    tbH = tbW * (layout.heightIn / layout.widthIn);
  } else if (settings.titleBlock === "band") {
    tbW = innerW;
    tbH = Math.min(Math.max(innerW * 0.06, 72 * k), 220 * k);
  }
  const gap = settings.titleBlock === "corner" ? margin * 0.5 + 12 * k : 0;
  const outW = Math.round(innerW);
  const outH = Math.round(drawH + margin * 2 + (tbH ? tbH + gap : 0) + (settings.titleBlock === "corner" ? margin * 0.5 : 0));

  const out = document.createElement("canvas");
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext("2d")!;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.drawImage(capture.canvas, margin, margin);

  if (settings.titleBlock === "corner") {
    drawLayoutTitleBlock(ctx, outW - margin - tbW, margin + drawH + gap, tbW, tbH, titleBlock, layout, palette, logo);
  } else if (settings.titleBlock === "band") {
    drawBandTitleBlock(ctx, 0, outH - tbH, outW, tbH, titleBlock, palette, logo);
  }
  return out;
}

export async function renderExportImage(
  rfi: ReactFlowInstance,
  settings: ImageExportSettings,
  titleBlock: TitleBlock,
  layout: TitleBlockLayout,
  opts: { pixelRatio?: number; quiet?: boolean } = {},
): Promise<HTMLCanvasElement | null> {
  const capture = await captureSchematicToCanvas(rfi, {
    pixelRatio: opts.pixelRatio ?? settings.scale,
    theme: settings.theme,
    padding: 20,
    quiet: opts.quiet,
  });
  if (!capture) return null;
  return composeExportImage({ capture, settings, titleBlock, layout });
}

export function exportFileName(tb: TitleBlock, ext: string): string {
  const base = (tb.showName || tb.drawingTitle || "schematic").replace(/[^\p{L}\p{N} _.-]/gu, "").trim() || "schematic";
  return `${base}.${ext}`;
}

export function canvasToBlob(canvas: HTMLCanvasElement, format: "png" | "jpg"): Promise<Blob | null> {
  return new Promise((resolve) =>
    canvas.toBlob(resolve, format === "jpg" ? "image/jpeg" : "image/png", format === "jpg" ? 0.92 : undefined),
  );
}
