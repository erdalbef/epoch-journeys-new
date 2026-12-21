import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Serve only the local converter. No request body, file upload, or passenger storage.
export async function GET() {
  const session = await getServerSession(authOptions);
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow",
    "Vary": "Cookie",
    "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  if (session?.user?.role !== "ADMIN") {
    return new Response(null, { status: 403, headers });
  }
  const packed = await readFile(join(process.cwd(), "src/app/(admin)/admin/epoch-ai/passenger-list/converter.html.gz"));
  headers.set("Content-Type", "text/html; charset=utf-8");
  // The gzip file is a storage format. Always stream decoded HTML.
  // The hosting layer handles any transport compression.
  const html = gunzipSync(packed, { maxOutputLength: 12_000_000 });
  const chunkSize = 64 * 1024;
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const end = Math.min(offset + chunkSize, html.length);
      controller.enqueue(new Uint8Array(html.subarray(offset, end)));
      offset = end;
      if (offset === html.length) controller.close();
    },
  });
  return new Response(body, { headers });
}
