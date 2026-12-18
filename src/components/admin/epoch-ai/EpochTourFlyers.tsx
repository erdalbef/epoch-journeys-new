"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { DestinationBanner, downloadFlyer, flyerEndpoint, RepeatFlyer, saveWordFlyer, type ReviewedBanner } from "./FlyerWorkflows";
import { parseFlyerDetails } from "@/lib/epoch-ai/parseFlyerDetails";
import {
  flyerFilename, flyerSourceDraft, FLYER_BANNER_HEIGHT, FLYER_BANNER_MAX_BYTES, FLYER_BANNER_WIDTH,
  tourFlyerSchema, type FlyerTourSource, type TourFlyerDraft,
} from "@/lib/epoch-ai/tourFlyerDraft";

type TourMatch = { id: string; title: string; tourCode: string | null; destinations: string[] };
export type FlyerSearch = { query: string };
const endpoint = flyerEndpoint;
const inputStyle = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm font-normal";
const primary = "rounded-lg bg-[#001F3F] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondary = "rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50";

const fields: { key: keyof TourFlyerDraft; label: string; rows?: number; max: number; required?: boolean; placeholder?: string }[] = [
  { key: "title", label: "Flyer title", max: 150, required: true },
  { key: "destinations", label: "Destinations", max: 300 },
  { key: "travelDates", label: "Travel dates", max: 110, required: true },
  { key: "priest", label: "Priest / spiritual director", max: 120, required: true },
  { key: "groupLeader", label: "Group leader", max: 120, required: true },
  { key: "groupLeaderContact", label: "Group leader phone and email", max: 150 },
  { key: "price", label: "Tour price and basis", max: 140, required: true, placeholder: "$5,900 per person" },
  { key: "priceNote", label: "Additional price or group-size note", max: 140 },
  { key: "earlyDiscount", label: "Early registration discount", max: 140 },
  { key: "singleSupplement", label: "Single supplement", max: 80 },
  { key: "deposit", label: "Deposit amount and due date", max: 150 },
  { key: "paymentSchedule", label: "Payment schedule", max: 700, rows: 4, required: true, placeholder: "Enter each remaining payment on its own line with the amount and due date." },
  { key: "inclusions", label: "Tour price includes", max: 1300, rows: 3 },
  { key: "exclusions", label: "Not included", max: 1000, rows: 2 },
  { key: "itinerary", label: "Itinerary for the flyer", max: 24000, rows: 12, required: true },
];

function loadImage(source: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const timeout = window.setTimeout(() => reject(new Error("A destination photo took too long to load.")), 6000);
    image.crossOrigin = "anonymous";
    image.onload = () => { window.clearTimeout(timeout); resolve(image); };
    image.onerror = () => {
      window.clearTimeout(timeout);
      reject(new Error("A destination photo could not be loaded. You can upload it directly."));
    };
    image.src = source;
  });
}

function isPreviousFlyer(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function isBannerPhoto(file: File) {
  return ["image/jpeg", "image/png", "image/webp"].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name);
}

async function makeBanner(sources: string[]) {
  return composeBanner(await Promise.all(sources.map(loadImage)));
}

function composeBanner(photos: HTMLImageElement[]) {
  const canvas = document.createElement("canvas");
  canvas.width = FLYER_BANNER_WIDTH;
  canvas.height = FLYER_BANNER_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the banner on this browser.");

  photos.forEach((photo, index) => {
    const left = Math.round((index * canvas.width) / photos.length);
    const width = Math.round(((index + 1) * canvas.width) / photos.length) - left;
    const scale = Math.max(width / photo.naturalWidth, canvas.height / photo.naturalHeight);
    const cropWidth = width / scale;
    const cropHeight = canvas.height / scale;
    const verticalPosition = photo.naturalHeight > photo.naturalWidth ? 0.3 : 0.5;
    context.drawImage(photo,
      (photo.naturalWidth - cropWidth) / 2, (photo.naturalHeight - cropHeight) * verticalPosition,
      cropWidth, cropHeight, left, 0, width, canvas.height);
  });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not prepare the JPEG banner.")), "image/jpeg", 0.88);
  });
}

async function readTourResponse(params: URLSearchParams, signal: AbortSignal) {
  const response = await fetch(`${endpoint}?${params}`, { cache: "no-store", signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || data?.message || "Could not load tours.");
  return data;
}

export default function EpochTourFlyers({
  request, workingSource,
}: {
  request: FlyerSearch | null;
  workingSource: FlyerTourSource;
}) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<TourMatch[]>([]);
  const [draft, setDraft] = useState<TourFlyerDraft | null>(null);
  const [bookingDetails, setBookingDetails] = useState("");
  const [parsedDetails, setParsedDetails] = useState<ReturnType<typeof parseFlyerDetails> | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<"new" | "repeat">("new");
  const [approvedBanner, setApprovedBanner] = useState<ReviewedBanner>();
  const [sourceRevision, setSourceRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);
  const [exporting, setExporting] = useState(false);
  const pendingSearch = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const startDraft = useCallback((tour: FlyerTourSource) => {
    setDraft(flyerSourceDraft(tour));
    setBookingDetails("");
    setParsedDetails(null);
    setPhotos(tour.photos);
    setFiles([]);
    setApprovedBanner(undefined);
    setSourceRevision((revision) => revision + 1);
    if (fileInput.current) fileInput.current.value = "";
    setStatus(`Loaded itinerary for ${tour.title}.`);
  }, []);

  const findTours = useCallback(async (term: string, id?: string) => {
    pendingSearch.current?.abort();
    const controller = new AbortController();
    pendingSearch.current = controller;
    setSearching(true);
    setError("");
    setStatus("");
    setMatches([]);
    try {
      let selectedId = id;
      if (!selectedId) {
        const data = await readTourResponse(new URLSearchParams({ q: term }), controller.signal);
        const found = data.tours as TourMatch[];
        if (controller.signal.aborted) return;
        setMatches(found);
        if (!found.length) {
          setStatus("No saved tour with an itinerary matches this name.");
          return;
        }
        if (found.length === 1) selectedId = found[0].id;
      }
      if (selectedId) {
        const data = await readTourResponse(new URLSearchParams({ id: selectedId }), controller.signal);
        if (!controller.signal.aborted) {
          startDraft(data.tour as FlyerTourSource);
          setMatches([]);
        }
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Could not load tours.");
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }, [startDraft]);

  useEffect(() => {
    if (!request) return;
    setQuery(request.query);
    void findTours(request.query);
    return () => pendingSearch.current?.abort();
  }, [request, findTours]);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || exporting) return;
    const checked = tourFlyerSchema.safeParse(draft);
    if (!checked.success) {
      setError(checked.error.issues[0].message);
      return;
    }
    if (!approvedBanner && !photos.length && !files.length) {
      setError("Add destination photos or a previous flyer PDF for the banner.");
      return;
    }

    const objectUrls: string[] = [];
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const save = submitter?.getAttribute("value") === "save";
    setExporting(true);
    setError("");
    setStatus("");
    try {
      let reused: Blob | undefined;
      let exactBanner: Blob | undefined;
      const previousFlyer = !approvedBanner && files.length === 1 && isPreviousFlyer(files[0]) ? files[0] : null;
      if (previousFlyer) {
        const { extractPreviousFlyerBanner, MAX_PREVIOUS_FLYER_BYTES } = await import("@/lib/epoch-ai/previousFlyerBanner");
        if (previousFlyer.size > MAX_PREVIOUS_FLYER_BYTES) {
          throw new Error("Choose a previous flyer PDF under 25 MB.");
        }
        const { bytes, distance } = await extractPreviousFlyerBanner(
          new Uint8Array(await previousFlyer.arrayBuffer()),
          FLYER_BANNER_WIDTH / FLYER_BANNER_HEIGHT,
        );
        reused = new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
        if (distance < 0.025 && reused.size <= FLYER_BANNER_MAX_BYTES) exactBanner = reused;
      }

      let banner = approvedBanner?.file ?? exactBanner;
      if (!banner) {
        for (const image of reused ? [reused] : files) objectUrls.push(URL.createObjectURL(image));
        const sources = objectUrls.length ? objectUrls : photos.map((photo) => {
          const url = new URL(photo, window.location.origin);
          if (url.origin !== window.location.origin && url.protocol !== "https:") {
            throw new Error("Upload the destination photos directly.");
          }
          return url.href;
        });
        banner = await makeBanner(sources);
      }
      const form = new FormData();
      form.set("flyer", JSON.stringify(checked.data));
      form.set("banner", banner, "destination-banner.jpg");
      if (approvedBanner?.credits.length) form.set("bannerCredits", JSON.stringify(approvedBanner.credits));
      const response = await fetch(endpoint, { method: "POST", body: form });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || payload?.message || "Could not prepare the flyer.");
      }
      const file = await response.blob();
      const filename = flyerFilename(checked.data.title);
      const shortened = response.headers.get("X-Epoch-Flyer-Itinerary") === "shortened";
      if (save) {
        await saveWordFlyer(file, filename);
        setStatus(shortened
          ? "Word flyer saved. Review the shortened day descriptions before sharing."
          : "Word flyer added to Saved flyers. Open Repeat a tour to use it again.");
        return;
      }
      downloadFlyer(file, filename);
      setStatus(shortened
        ? "Word draft downloaded. Epoch AI shortened the day descriptions to fit two pages. Review before sharing."
        : "Word draft downloaded. Review the two-page print layout before distributing it.");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not prepare the flyer.");
    } finally {
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
      setExporting(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold text-[#001F3F]">Glory Tours Flyer</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={mode === "new" ? primary : secondary} aria-pressed={mode === "new"}
          onClick={() => setMode("new")}>New destination</button>
        <button type="button" className={mode === "repeat" ? primary : secondary} aria-pressed={mode === "repeat"}
          onClick={() => setMode("repeat")}>Repeat a tour</button>
      </div>
      <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault();
        void findTours(query.trim());
      }}>
        <label className="min-w-56 flex-1 text-sm font-medium">
          Tour name or code
          <input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={150}
            className={inputStyle} placeholder="Enter a tour name or code" />
        </label>
        <button type="submit" className={actionButtonClass("review")} disabled={searching || exporting}>Find tour</button>
        <button type="button" className={actionButtonClass("review")}
          disabled={!workingSource.title.trim() || !workingSource.itinerary.trim() || searching || exporting}
          onClick={() => { setMatches([]); setError(""); startDraft(workingSource); }}>
          Use current AI itinerary
        </button>
      </form>
      {searching && <p role="status" className="mt-3 text-sm text-slate-600">Looking up the itinerary…</p>}
      {matches.length > 0 && (
        <ul className="mt-3 divide-y rounded-lg border">
          {matches.map((tour) => (
            <li key={tour.id}>
              <button type="button" className="block w-full p-3 text-left text-sm hover:bg-slate-50"
                onClick={() => void findTours("", tour.id)}>
                <span className="font-semibold">{tour.title}</span>
                <span className="mt-0.5 block text-slate-600">{[tour.tourCode, ...tour.destinations].filter(Boolean).join(", ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {mode === "repeat" && <RepeatFlyer itinerary={draft?.itinerary ?? ""} />}
      {draft && mode === "new" && (
        <form className="mt-5 grid gap-4 border-t pt-5 sm:grid-cols-2" onSubmit={download}>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 sm:col-span-2">
            <label className="block text-sm font-semibold text-[#001F3F]">
              Paste reservations and payment details
              <textarea
                value={bookingDetails}
                onChange={(event) => { setBookingDetails(event.target.value); setParsedDetails(null); }}
                rows={5}
                maxLength={8000}
                className={inputStyle}
                placeholder="Paste the contact, spiritual director, price, and payment terms as one block."
              />
            </label>
            <button type="button" className={actionButtonClass("review") + " mt-2"}
              disabled={!bookingDetails.trim() || searching || exporting}
              onClick={() => {
                const parsed = parseFlyerDetails(bookingDetails);
                setDraft((current) => current && { ...current, ...parsed.fields });
                setParsedDetails(parsed);
              }}>
              Fill flyer details
            </button>
            {parsedDetails && (
              <div role="status" className="mt-2 space-y-1 text-sm text-slate-700">
                <p>{Object.keys(parsedDetails.fields).length
                  ? "Review the filled fields below."
                  : "No matching flyer details were found in the pasted text."}</p>
                {parsedDetails.paymentTotal && (
                  <p>Pasted payments total <strong>{parsedDetails.paymentTotal}</strong>.
                    {!parsedDetails.fields.price && " Enter the confirmed tour price separately."}</p>
                )}
                {parsedDetails.missingDateYear && <p>Confirm the year for deadlines that omit it.</p>}
                {parsedDetails.skipped.length > 0 && (
                  <details>
                    <summary>Review lines that need manual entry</summary>
                    <ul className="ml-5 list-disc">
                      {parsedDetails.skipped.map((line, index) => <li key={index}>{line}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </div>
          {fields.map(({ key, label, rows, max, required, placeholder }) => {
            const update = (value: string) => setDraft({ ...draft, [key]: value });
            return (
              <label key={key} className={`text-sm font-medium ${rows ? "sm:col-span-2" : ""}`}>
                {label}
                {rows ? (
                  <textarea className={inputStyle} value={draft[key]} onChange={(event) => update(event.target.value)}
                    rows={rows} maxLength={max} required={required} placeholder={placeholder} />
                ) : (
                  <input className={inputStyle} value={draft[key]} onChange={(event) => update(event.target.value)}
                    maxLength={max} required={required} placeholder={placeholder} />
                )}
              </label>
            );
          })}
          <DestinationBanner key={sourceRevision} draft={draft} loadPhoto={loadImage} composeBanner={composeBanner}
            approvedFile={approvedBanner?.file} onBannerChange={(banner) => {
            setApprovedBanner(banner);
            if (banner) {
              setFiles([]);
              if (fileInput.current) fileInput.current.value = "";
            }
          }} />
          <label className="text-sm font-medium sm:col-span-2">
            Destination banner photos or previous flyer PDF
            <input ref={fileInput} className={inputStyle} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" multiple
              onChange={(event) => {
                const selected = Array.from(event.target.files ?? []);
                const pdfs = selected.filter(isPreviousFlyer);
                const error = pdfs.length && selected.length !== 1
                  ? "Choose one previous flyer PDF by itself."
                  : selected.length > 4
                    ? "Select up to four destination photos."
                    : !pdfs.length && selected.some((file) => !isBannerPhoto(file))
                      ? "Choose JPG, PNG or WebP photos, or one previous flyer PDF."
                      : "";
                if (error) event.target.value = "";
                setFiles(error ? [] : selected);
                if (!error && selected.length) setApprovedBanner(undefined);
                setError(error);
              }} />
            <span className="mt-1 block text-xs font-normal text-slate-600">
              {approvedBanner ? "Uses the reviewed destination banner." : files.length === 1 && isPreviousFlyer(files[0])
                ? "The banner on the first page will be reused when you download the flyer."
                : files.length ? `${files.length} uploaded photo(s) selected.`
                  : photos.length ? "Uses the saved tour photos. Choose replacement photos or a previous flyer PDF to change the banner."
                    : "Upload one to four JPG, PNG or WebP photos, or one previous flyer PDF."}
            </span>
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" className={actionButtonClass("review")} disabled={exporting || searching}>
              {exporting ? "Preparing flyer…" : "Download Word flyer"}
            </button>
            <button type="submit" value="save" className={actionButtonClass("confirm")} disabled={exporting || searching}>Save Word flyer</button>
          </div>
        </form>
      )}
      {status && <p role="status" className="mt-3 text-sm text-slate-700">{status}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    </section>
  );
}
