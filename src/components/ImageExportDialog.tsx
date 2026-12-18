import { useEffect, useRef, useState } from "react";
import type { ReactFlowInstance } from "@xyflow/react";
import { useSchematicStore } from "../store";
import { capExportPixelRatio } from "../exportUtils";
import {
  type ImageExportSettings,
  type ImageBackground,
  loadImageExportSettings,
  saveImageExportSettings,
  renderExportImage,
  canvasToBlob,
  exportFileName,
} from "../imageExport";

interface Props {
  reactFlowInstance: ReactFlowInstance;
  onClose: () => void;
  onEditTitleBlock: () => void;
}

const PREVIEW_MAX_W = 1100;

function Segmented<T extends string | number>({
  value, options, onChange,
}: { value: T; options: { value: T; label: string; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded border border-[var(--color-border)] overflow-hidden">
      {options.map((o) => (
        <button
          key={String(o.value)}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`px-2.5 py-1 text-xs cursor-pointer border-r last:border-r-0 border-[var(--color-border)] ${
            value === o.value
              ? "bg-blue-600 text-white"
              : "bg-white text-[var(--color-text)] hover:bg-gray-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="w-24 shrink-0 pt-1 text-xs text-[var(--color-text-muted)]">{label}</div>
      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function readLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 800 / (img.width || 800), 400 / (img.height || 400));
        const c = document.createElement("canvas");
        c.width = Math.round((img.width || 800) * k);
        c.height = Math.round((img.height || 400) * k);
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/png"));
      };
      img.onerror = reject;
      img.src = reader.result as string;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function ImageExportDialog({ reactFlowInstance, onClose, onEditTitleBlock }: Props) {
  const titleBlock = useSchematicStore((s) => s.titleBlock);
  const layout = useSchematicStore((s) => s.titleBlockLayout);
  const addToast = useSchematicStore((s) => s.addToast);
  const [settings, setSettings] = useState<ImageExportSettings>(loadImageExportSettings);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [outSize, setOutSize] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);
  const renderSeq = useRef(0);

  const update = (patch: Partial<ImageExportSettings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveImageExportSettings(next);
      return next;
    });

  const setBackground = (bg: ImageBackground) => {
    // Light/dark backgrounds imply the matching schematic colours; the user can still override.
    if (bg === "dark") update({ background: bg, theme: "dark" });
    else if (bg === "light") update({ background: bg, theme: "light" });
    else update({ background: bg });
  };

  // Live preview, debounced, rendered small so it stays snappy.
  useEffect(() => {
    const seq = ++renderSeq.current;
    const t = setTimeout(async () => {
      setRendering(true);
      const nodes = reactFlowInstance.getNodes();
      if (nodes.length === 0) { setRendering(false); return; }
      const b = reactFlowInstance.getNodesBounds(nodes);
      const cssW = b.width + 40 + settings.margin * 2;
      const previewRatio = Math.min(1, PREVIEW_MAX_W / cssW);
      const canvas = await renderExportImage(reactFlowInstance, settings, titleBlock, layout, {
        pixelRatio: previewRatio, quiet: true,
      });
      if (seq !== renderSeq.current) return;
      setRendering(false);
      if (!canvas) return;
      const k = capExportPixelRatio(settings.scale, b.width + 40, b.height + 40) / previewRatio;
      setOutSize({ w: Math.round(canvas.width * k), h: Math.round(canvas.height * k) });
      const blob = await canvasToBlob(canvas, "png");
      if (!blob || seq !== renderSeq.current) return;
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(blob);
      });
    }, 350);
    return () => clearTimeout(t);
  }, [settings, titleBlock, layout, reactFlowInstance]);

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const doExport = async () => {
    setBusy(true);
    try {
      const canvas = await renderExportImage(reactFlowInstance, settings, titleBlock, layout);
      if (!canvas) return;
      const blob = await canvasToBlob(canvas, settings.format);
      if (!blob) {
        addToast("Export failed — the image is too large for this device. Try a smaller size.", "error");
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.download = exportFileName(titleBlock, settings.format);
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const hasTitleData = Boolean(
    titleBlock.logo || titleBlock.showName || titleBlock.drawingTitle || titleBlock.venue || titleBlock.company,
  );
  const checker =
    "repeating-conic-gradient(#d4d4d8 0% 25%, #ffffff 0% 50%) 50% / 16px 16px";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div
        className="bg-white border border-[var(--color-border)] rounded-lg shadow-2xl w-[min(1100px,95vw)] max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between shrink-0">
          <h2 className="text-sm font-semibold text-[var(--color-text-heading)]">Export Image</h2>
          <button onClick={onClose} className="text-[var(--color-text-muted)] hover:text-[var(--color-text-heading)] text-lg leading-none cursor-pointer">
            &times;
          </button>
        </div>

        <div className="flex flex-col md:flex-row min-h-0 flex-1">
          {/* Preview */}
          <div className="flex-1 min-h-[220px] p-3 flex items-center justify-center bg-gray-100 overflow-auto relative">
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Export preview"
                className="max-w-full max-h-[70vh] shadow-md"
                style={{ background: settings.background === "transparent" && settings.format === "png" ? checker : undefined }}
              />
            ) : (
              <span className="text-xs text-[var(--color-text-muted)]">Rendering preview…</span>
            )}
            {rendering && previewUrl && (
              <span className="absolute top-2 right-3 text-[10px] text-[var(--color-text-muted)]">updating…</span>
            )}
          </div>

          {/* Options */}
          <div className="w-full md:w-[360px] shrink-0 p-4 space-y-3 overflow-y-auto border-t md:border-t-0 md:border-l border-[var(--color-border)]">
            <Row label="Background">
              <Segmented<ImageBackground>
                value={settings.background}
                onChange={setBackground}
                options={[
                  { value: "dark", label: "Dark" },
                  { value: "light", label: "Light" },
                  { value: "transparent", label: "None", title: "Transparent (PNG only)" },
                  { value: "custom", label: "Custom" },
                ]}
              />
              {settings.background === "custom" && (
                <input
                  type="color"
                  value={settings.customColor}
                  onChange={(e) => update({ customColor: e.target.value })}
                  className="w-8 h-7 p-0 border border-[var(--color-border)] rounded cursor-pointer"
                />
              )}
            </Row>

            <Row label="Schematic colors">
              <Segmented<"light" | "dark">
                value={settings.theme}
                onChange={(theme) => update({ theme })}
                options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]}
              />
            </Row>

            <Row label="Title block">
              <Segmented<ImageExportSettings["titleBlock"]>
                value={settings.titleBlock}
                onChange={(titleBlock) => update({ titleBlock })}
                options={[
                  { value: "band", label: "Strip", title: "Full-width strip under the drawing" },
                  { value: "corner", label: "Corner", title: "Your title block layout, bottom right" },
                  { value: "none", label: "None" },
                ]}
              />
              {settings.titleBlock !== "none" && (
                <button onClick={onEditTitleBlock} className="text-xs text-blue-600 hover:underline cursor-pointer">
                  Edit title block & logo…
                </button>
              )}
              {settings.titleBlock !== "none" && !hasTitleData && (
                <p className="w-full text-[11px] text-amber-700">
                  The title block is empty — add a show name, venue and logo in “Edit title block & logo…”.
                </p>
              )}
            </Row>

            {settings.titleBlock !== "none" && (
              <Row label="Logo on dark">
                {settings.darkLogo ? (
                  <>
                    <img src={settings.darkLogo} alt="" className="h-8 max-w-[120px] object-contain bg-slate-800 rounded px-1" />
                    <button onClick={() => update({ darkLogo: "" })} className="text-xs text-red-600 hover:underline cursor-pointer">
                      Remove
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => logoInput.current?.click()}
                    className="text-xs px-2 py-1 border border-[var(--color-border)] rounded hover:bg-gray-100 cursor-pointer"
                  >
                    Upload light version…
                  </button>
                )}
                <input
                  ref={logoInput}
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    try { update({ darkLogo: await readLogoFile(f) }); }
                    catch { addToast("Couldn't read that image.", "error"); }
                  }}
                />
                <p className="w-full text-[11px] text-[var(--color-text-muted)]">
                  Optional. Used instead of the main logo when the export is dark.
                </p>
              </Row>
            )}

            <Row label="Margin">
              <input
                type="range" min={0} max={200} step={10}
                value={settings.margin}
                onChange={(e) => update({ margin: Number(e.target.value) })}
                className="flex-1"
              />
              <span className="text-xs w-10 text-right text-[var(--color-text)]">{settings.margin}px</span>
            </Row>

            <Row label="Size">
              <Segmented<ImageExportSettings["scale"]>
                value={settings.scale}
                onChange={(scale) => update({ scale })}
                options={[1, 2, 3, 4].map((v) => ({ value: v as 1 | 2 | 3 | 4, label: `${v}×` }))}
              />
              {outSize && (
                <span className="text-[11px] text-[var(--color-text-muted)]">≈ {outSize.w} × {outSize.h} px</span>
              )}
            </Row>

            <Row label="Format">
              <Segmented<"png" | "jpg">
                value={settings.format}
                onChange={(format) => update({ format })}
                options={[{ value: "png", label: "PNG" }, { value: "jpg", label: "JPG" }]}
              />
              {settings.format === "jpg" && settings.background === "transparent" && (
                <span className="text-[11px] text-[var(--color-text-muted)]">JPG has no transparency — a solid background is used.</span>
              )}
            </Row>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-[var(--color-border)] flex justify-end gap-2 shrink-0">
          <button onClick={onClose} className="px-3 py-1.5 text-xs rounded border border-[var(--color-border)] hover:bg-gray-100 cursor-pointer">
            Cancel
          </button>
          <button
            onClick={doExport}
            disabled={busy}
            className="px-3 py-1.5 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            {busy ? "Exporting…" : `Export ${settings.format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
