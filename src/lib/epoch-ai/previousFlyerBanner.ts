import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

export const MAX_PREVIOUS_FLYER_BYTES = 25 * 1024 * 1024;

function name(value: string) {
  return PDFName.of(value);
}

export async function extractPreviousFlyerBanner(bytes: Uint8Array, aspect: number) {
  if (bytes.byteLength > MAX_PREVIOUS_FLYER_BYTES) {
    throw new Error("Choose a previous flyer PDF under 25 MB.");
  }
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new Error("Choose a valid previous flyer PDF.");
  }

  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  } catch {
    throw new Error("The previous flyer PDF could not be read. Upload the banner as a JPG.");
  }

  const firstPage = pdf.getPages()[0];
  const resources = firstPage?.node.Resources();
  const pending = resources ? [resources] : [];
  const visited = new Set<PDFDict>();
  const matches: { bytes: Uint8Array; width: number; height: number; distance: number }[] = [];

  while (pending.length && visited.size < 40) {
    const current = pending.pop()!;
    if (visited.has(current)) continue;
    visited.add(current);

    const images = current.lookup(name("XObject"));
    if (!(images instanceof PDFDict)) continue;
    for (const [, entry] of images.entries()) {
      const stream = pdf.context.lookup(entry);
      if (!(stream instanceof PDFRawStream)) continue;
      const subtype = stream.dict.lookup(name("Subtype"));
      if (subtype === name("Form")) {
        const nested = stream.dict.lookup(name("Resources"));
        if (nested instanceof PDFDict && !visited.has(nested)) pending.push(nested);
      }
      if (subtype !== name("Image")) continue;

      const widthValue = stream.dict.lookup(name("Width"));
      const heightValue = stream.dict.lookup(name("Height"));
      if (!(widthValue instanceof PDFNumber) || !(heightValue instanceof PDFNumber)) continue;
      const width = widthValue.asNumber();
      const height = heightValue.asNumber();
      const distance = Math.abs(Math.log(width / height / aspect));
      if (width < 360 || height < 60 || width * height > 24_000_000 || !Number.isFinite(distance) || distance > 0.36) continue;

      const filter = stream.dict.lookup(name("Filter"));
      const singleFilter = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
      if (singleFilter !== name("DCTDecode") || stream.dict.has(name("SMask")) || stream.dict.has(name("Mask"))) continue;
      const contents = stream.getContents();
      if (contents[0] !== 0xff || contents[1] !== 0xd8 || contents[2] !== 0xff) continue;
      matches.push({ bytes: contents, width, height, distance });
    }
  }

  matches.sort((a, b) => a.distance - b.distance || b.width * b.height - a.width * a.height);
  if (!matches[0]) {
    throw new Error("No separate JPG banner was found on the first page of the PDF. Upload the banner as a JPG.");
  }
  return matches[0];
}
