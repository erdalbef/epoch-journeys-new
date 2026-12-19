// No document URL, rendering, scripts, OCR, external fonts or third-party worker.
export async function readFirstPage(
  data: Uint8Array<ArrayBuffer>,
): Promise<string> {
  // Resolve the worker only in the browser. The server build treats the
  // PDF.js module as external and must never try to require this ESM asset.
  const asset = typeof window !== "undefined"
    ? new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url)
    : null;
  if (!asset) throw Error("PDF inspection requires a browser");
  const worker = new URL(asset.href, window.location.href);
  if (worker.origin !== window.location.origin || !/^https?:$/.test(worker.protocol))
    throw Error("Local worker unavailable");
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = worker.href;
  const task = pdf.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    enableXfa: false,
    verbosity: pdf.VerbosityLevel.ERRORS,
    stopAtErrors: true,
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const first = async () => {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const reader = page.streamTextContent().getReader();
      let text = "";
      try {
        for (let i = 0; i < 80 && text.length < 8000; i++) {
          const part = await reader.read();
          if (part.done) break;
          for (const item of part.value.items) {
            if ("str" in item)
              text += item.str.slice(0, 8000 - text.length) + " ";
            if (text.length >= 8000) break;
          }
        }
        return text;
      } finally {
        void reader.cancel().catch(() => {});
      }
    };
    return await Promise.race([
      first(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Local scan timed out")), 3000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    void task.destroy().catch(() => {});
  }
}
