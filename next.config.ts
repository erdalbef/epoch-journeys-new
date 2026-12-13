import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["exceljs", "pdfjs-dist", "@napi-rs/canvas", "tesseract.js"],
  outputFileTracingIncludes: {
    "/api/admin/epoch-ai/tour-flyers": [
      "./src/lib/epoch-ai/templates/glory-tours-flyer.docx",
    ],
    "/api/admin/epoch-ai/convert-document": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/cmaps/**/*",
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
      "./node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
      "./node_modules/@tesseract.js-data/bul/4.0.0_best_int/bul.traineddata.gz",
      "./node_modules/tesseract.js/src/**/*",
      "./node_modules/tesseract.js-core/*lstm.js",
      "./node_modules/tesseract.js-core/*lstm.wasm",
      "./public/fonts/NotoSans-Regular.ttf",
    ],
    "/api/admin/accounting/review-saved-documents": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/pdfjs-dist/cmaps/**/*",
      "./node_modules/pdfjs-dist/standard_fonts/**/*",
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "20mb",
    },
  },
};

export default nextConfig;