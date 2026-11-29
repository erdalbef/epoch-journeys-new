import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { AnnotationMode } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy } from "pdfjs-dist/types/src/display/api";
import { createWorker, OEM, PSM } from "tesseract.js";

import { DocumentConversionError } from "./conversionFormats";
import type { PdfTextToken } from "./pdfTextRows";

const MAX_OCR_PAGES = 8;

export async function recognizePdfPages(pdf: PDFDocumentProxy, numbers: number[]) {
  if (numbers.length > MAX_OCR_PAGES) {
    throw new DocumentConversionError(`This PDF needs OCR on ${numbers.length} pages. Convert up to ${MAX_OCR_PAGES} scanned pages at a time.`);
  }
  const modules = join(process.cwd(), "node_modules");
  const langPath = await mkdtemp(join(tmpdir(), "epoch-ocr-"));
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  try {
    // Stage only the reusable OCR language packs. Documents remain in memory.
    await Promise.all(["eng", "bul"].map((code) => copyFile(
      join(modules, "@tesseract.js-data", code, "4.0.0_best_int", `${code}.traineddata.gz`),
      join(langPath, `${code}.traineddata.gz`),
    )));
    worker = await createWorker("eng+bul", OEM.LSTM_ONLY, {
      langPath,
      cacheMethod: "none",
      workerPath: join(modules, "tesseract.js", "src", "worker-script", "node", "index.js"),
      errorHandler: () => undefined,
    });
    const recognized = new Map<number, PdfTextToken[]>();
    const deadline = Date.now() + 42_000;
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: "168" });
    for (const number of numbers) {
      const page = await pdf.getPage(number);
      try {
        const natural = page.getViewport({ scale: 1 });
        const scale = Math.min(2.35, 2160 / Math.max(natural.width, natural.height));
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
        // PDF.js accepts the equivalent native canvas/context API in its Node runtime.
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D,
          viewport,
          annotationMode: AnnotationMode.DISABLE,
        }).promise;

        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new DocumentConversionError("OCR timed out. Convert fewer pages at a time.");
        const timeout = AbortSignal.timeout(remaining);
        let abort: () => void = () => undefined;
        const expired = new Promise<never>((_, reject) => {
          abort = () => reject(new DocumentConversionError("OCR timed out. Convert fewer pages at a time."));
          timeout.addEventListener("abort", abort, { once: true });
        });
        const { data } = await Promise.race([
          worker.recognize(canvas.toBuffer("image/png"), {}, { text: true, blocks: true }),
          expired,
        ]).finally(() => timeout.removeEventListener("abort", abort));

        const lines = (data.blocks ?? []).flatMap((block) =>
          block.paragraphs.flatMap(({ lines }) => lines),
        );
        recognized.set(number, lines.flatMap((line) => line.words.map(({ text, bbox }) => ({
          str: text,
          transform: [1, 0, 0, 1, bbox.x0 / scale, -line.bbox.y1 / scale],
          width: (bbox.x1 - bbox.x0) / scale,
          height: (bbox.y1 - bbox.y0) / scale,
        }))));
      } finally {
        page.cleanup();
      }
    }
    return recognized;
  } finally {
    await worker?.terminate();
    await rm(langPath, { recursive: true, force: true });
  }
}
