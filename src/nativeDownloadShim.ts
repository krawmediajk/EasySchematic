/**
 * Android (Capacitor) shell only: the WebView ignores <a download href="blob:…">,
 * so every export (save project, PDF, PNG, reports) would silently do nothing.
 * This intercepts those downloads, writes the file to the app cache with the
 * Filesystem plugin and opens the Android share sheet (Save to Files / Drive / send).
 * Uses window.Capacitor.Plugins so nothing extra has to be bundled into the web build.
 */

type CapPlugins = {
  Filesystem?: { writeFile(o: { path: string; data: string; directory: string }): Promise<{ uri: string }> };
  Share?: { share(o: { title?: string; files?: string[]; dialogTitle?: string }): Promise<unknown> };
};
type CapGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string; Plugins?: CapPlugins };

function cap(): CapGlobal | undefined {
  return (window as unknown as { Capacitor?: CapGlobal }).Capacitor;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) bin += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  return btoa(bin);
}

async function saveViaShare(href: string, filename: string): Promise<void> {
  const plugins = cap()?.Plugins;
  if (!plugins?.Filesystem || !plugins?.Share) throw new Error("Capacitor plugins missing");
  const blob = await (await fetch(href)).blob();
  const safeName = (filename || "easyschematic-export").replace(/[\\/:*?"<>|]/g, "_");
  const { uri } = await plugins.Filesystem.writeFile({
    path: safeName,
    data: await blobToBase64(blob),
    directory: "CACHE",
  });
  await plugins.Share.share({ title: safeName, files: [uri], dialogTitle: safeName });
}

function isDownloadAnchor(a: HTMLAnchorElement): boolean {
  return a.hasAttribute("download") && /^(blob:|data:)/.test(a.href);
}

export function installNativeDownloadShim(): void {
  const c = cap();
  if (!c?.isNativePlatform?.() || c.getPlatform?.() !== "android") return;

  const handle = (a: HTMLAnchorElement) => {
    saveViaShare(a.href, a.getAttribute("download") || "").catch((err) => {
      console.error("[EasySchematic] export failed", err);
      alert("Export failed: " + (err instanceof Error ? err.message : String(err)));
    });
  };

  // Programmatic a.click() (how most exporters, jsPDF included, trigger downloads)
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (isDownloadAnchor(this)) return handle(this);
    return origClick.call(this);
  };

  // Real taps on download links
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (a && isDownloadAnchor(a as HTMLAnchorElement)) {
        e.preventDefault();
        handle(a as HTMLAnchorElement);
      }
    },
    true,
  );
}
