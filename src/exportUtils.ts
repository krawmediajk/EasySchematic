import { type ReactFlowInstance, getViewportForBounds } from "@xyflow/react";
import { toBlob, toCanvas, toSvg } from "html-to-image";
import { freezeSvgColors } from "./freezeSvgColors";
import { describeExportError, scrubXmlIllegalDom } from "./exportCapturePrep";
import { useSchematicStore } from "./store";

const EXPORT_PADDING = 40;

export interface RasterBudget {
  /** Longest allowed side of the output bitmap. */
  maxDimensionPx: number;
  /** Total allowed pixels of the output bitmap. */
  maxAreaPx: number;
}

// Image-download budget: caps the raster so a large capture can't demand a
// multi-gigapixel canvas — pixelRatio 4 over the full schematic bounds was
// allocating GBs and near-crashing 8GB machines (#383). Kept deliberately
// tighter than the PDF page budget (pdfExport.ts): full-schematic bounds are
// unbounded in a way paper sizes never are. The area cap additionally bounds
// captures big in BOTH dimensions (12000×12000 alone would be a 576MB bitmap).
const IMAGE_RASTER_BUDGET: RasterBudget = {
  maxDimensionPx: 12000,
  maxAreaPx: 64_000_000,
};

/** Largest pixelRatio that keeps a widthPx×heightPx capture inside the budget.
 *  One formula shared by image and PDF export — the budgets differ on purpose
 *  (see each budget's rationale), the math must not. May fall below 1 for
 *  outsized captures — downsampling the output is the point. */
export function capExportPixelRatio(
  target: number,
  widthPx: number,
  heightPx: number,
  budget: RasterBudget = IMAGE_RASTER_BUDGET,
): number {
  return Math.min(
    target,
    budget.maxDimensionPx / Math.max(widthPx, heightPx),
    Math.sqrt(budget.maxAreaPx / (widthPx * heightPx)),
  );
}

interface ExportOptions {
  pixelRatio?: number;
  format?: "png" | "svg";
  backgroundColor?: string;
}

export interface SchematicCapture {
  /** Raster of the schematic on a transparent background. */
  canvas: HTMLCanvasElement;
  /** Size of the captured area in CSS pixels (bounds + padding). */
  cssWidth: number;
  cssHeight: number;
  /** Raster pixels per CSS pixel actually used (after the budget cap). */
  pixelRatio: number;
}

/**
 * Capture the whole schematic as a transparent canvas, in either the light or
 * the dark colour scheme regardless of the app's current theme. Used by the
 * image-export dialog, which composes background, title block and logo itself.
 * Returns null (after a toast) when there is nothing to capture or it fails.
 */
export async function captureSchematicToCanvas(
  reactFlowInstance: ReactFlowInstance,
  opts: { pixelRatio: number; theme: "light" | "dark"; padding?: number; quiet?: boolean },
): Promise<SchematicCapture | null> {
  const padding = opts.padding ?? EXPORT_PADDING;
  const nodes = reactFlowInstance.getNodes();
  if (nodes.length === 0) return null;
  const bounds = reactFlowInstance.getNodesBounds(nodes);
  const width = bounds.width + padding * 2;
  const height = bounds.height + padding * 2;
  const viewport = getViewportForBounds(bounds, width, height, 0.5, 2, 0);

  const viewportEl = document.querySelector(".react-flow__viewport") as HTMLElement | null;
  const flowEl = document.querySelector(".react-flow") as HTMLElement | null;
  if (!viewportEl || !flowEl) return null;

  const ratio = capExportPixelRatio(opts.pixelRatio, width, height);

  const origGetPropertyValue = CSSStyleDeclaration.prototype.getPropertyValue;
  CSSStyleDeclaration.prototype.getPropertyValue = function (prop) {
    return origGetPropertyValue.call(this, prop) ?? "";
  };
  // [data-export-capturing] on <html> forces light variables; for a dark export
  // the canvas subtree gets its own .dark class, which re-declares the dark
  // variables (theme.css) and re-enables the .dark utility overrides there.
  document.documentElement.setAttribute("data-export-capturing", "");
  const addedDark = opts.theme === "dark" && !flowEl.classList.contains("dark");
  if (addedDark) flowEl.classList.add("dark");
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
  const restoreColors = freezeSvgColors(viewportEl);
  const restoreText = scrubXmlIllegalDom(viewportEl);
  try {
    const canvas = await toCanvas(viewportEl, {
      width,
      height,
      pixelRatio: ratio,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
        background: "transparent",
      },
    });
    return { canvas, cssWidth: width, cssHeight: height, pixelRatio: ratio };
  } catch (err) {
    console.error("Image capture failed:", err);
    if (!opts.quiet) {
      useSchematicStore.getState().addToast(`Image export failed — ${describeExportError(err)}`, "error");
    }
    return null;
  } finally {
    restoreText();
    restoreColors();
    if (addedDark) flowEl.classList.remove("dark");
    CSSStyleDeclaration.prototype.getPropertyValue = origGetPropertyValue;
    document.documentElement.removeAttribute("data-export-capturing");
  }
}

export async function exportImage(
  reactFlowInstance: ReactFlowInstance,
  options: ExportOptions = {},
) {
  const {
    pixelRatio = 3,
    format = "png",
    backgroundColor = "#ffffff",
  } = options;

  const nodes = reactFlowInstance.getNodes();
  if (nodes.length === 0) return;

  const bounds = reactFlowInstance.getNodesBounds(nodes);

  // Target dimensions with padding
  const width = bounds.width + EXPORT_PADDING * 2;
  const height = bounds.height + EXPORT_PADDING * 2;

  // Compute viewport that fits all nodes into our export area
  const viewport = getViewportForBounds(bounds, width, height, 0.5, 2, 0);

  const viewportEl = document.querySelector(
    ".react-flow__viewport",
  ) as HTMLElement;
  if (!viewportEl) return;

  const effectivePixelRatio = capExportPixelRatio(pixelRatio, width, height);

  // Firefox returns `undefined` from getPropertyValue() for unrecognized CSS
  // properties, but html-to-image calls .trim() on the result without a null
  // check. Patch it to return '' instead while html-to-image runs.
  const origGetPropertyValue = CSSStyleDeclaration.prototype.getPropertyValue;
  CSSStyleDeclaration.prototype.getPropertyValue = function (prop) {
    return origGetPropertyValue.call(this, prop) ?? '';
  };

  // Force light-mode colors during capture — see [data-export-capturing] in index.css
  document.documentElement.setAttribute("data-export-capturing", "");
  // Let the style override flush before html-to-image reads computed styles
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

  // Freeze var(--color-…) strokes to concrete colors so Chromium's html-to-image
  // clone keeps the connection lines (#173).
  const restoreColors = freezeSvgColors(viewportEl);
  // XML-illegal characters in labels make the serialized SVG ill-formed; the
  // capture then rejects with a bare Event (see exportCapturePrep.ts).
  const restoreText = scrubXmlIllegalDom(viewportEl);

  // Download from a Blob, never a base64 data URL: the URL doubles the image in
  // memory as a giant string, and Chrome silently drops data-URL downloads past
  // ~2MB — both bite on exactly the large schematics of #383.
  let blob: Blob | null;
  try {
    const captureOptions = {
      backgroundColor,
      width,
      height,
      pixelRatio: format === "svg" ? 1 : effectivePixelRatio,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
      },
    };
    if (format === "svg") {
      const dataUrl = await toSvg(viewportEl, captureOptions);
      const svgText = decodeURIComponent(
        dataUrl.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""),
      );
      blob = new Blob([svgText], { type: "image/svg+xml" });
    } else {
      blob = await toBlob(viewportEl, captureOptions);
    }
  } catch (err) {
    // Callers fire-and-forget exportImage: without this, a failed capture is
    // an unhandled rejection with no feedback at all.
    console.error(`${format.toUpperCase()} export failed:`, err);
    useSchematicStore
      .getState()
      .addToast(`${format.toUpperCase()} export failed — ${describeExportError(err)}`, "error");
    return;
  } finally {
    restoreText();
    restoreColors();
    CSSStyleDeclaration.prototype.getPropertyValue = origGetPropertyValue;
    document.documentElement.removeAttribute("data-export-capturing");
  }
  // canvas.toBlob resolves null when the browser can't encode the raster (iOS
  // Safari caps canvas area well below our own limits) — say so instead of a
  // silent no-op.
  if (!blob) {
    useSchematicStore
      .getState()
      .addToast("Export failed — the schematic is too large for this browser to render as an image.", "error");
    return;
  }

  // Trigger download
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = `schematic.${format}`;
  link.href = url;
  link.click();
  // The click only queues the download; revoke after it has been picked up.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
