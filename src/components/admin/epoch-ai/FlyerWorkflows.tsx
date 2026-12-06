"use client";

import { useEffect, useState } from "react";
import { itineraryProcurementStays } from "@/lib/epoch-ai/hotelStayCities";
import { MAX_SAVED_FLYER_BYTES, type openRepeatTourFlyer } from "@/lib/epoch-ai/repeatTourFlyer";
import type { TourFlyerDraft } from "@/lib/epoch-ai/tourFlyerDraft";

export const flyerEndpoint = "/api/admin/epoch-ai/tour-flyers";
export const flyerButton = "rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50";
const input = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm font-normal";
const section = "grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm";

async function responseError(response: Response, fallback: string) {
  const data = await response.json().catch(() => null);
  return new Error(data?.error || data?.message || fallback);
}

export function downloadFlyer(file: Blob, filename: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveWordFlyer(file: Blob, filename: string) {
  const body = new FormData();
  body.set("document", file, filename);
  const response = await fetch(`${flyerEndpoint}?save`, { method: "POST", body });
  if (!response.ok) throw await responseError(response, "Could not save the flyer.");
}

type SavedFlyer = { key: string; filename: string; uploadedAt: string };
type Source = { filename: string; file: Blob; flyer: Awaited<ReturnType<typeof openRepeatTourFlyer>> };

export function RepeatFlyer({ itinerary }: { itinerary: string }) {
  const [source, setSource] = useState<Source>();
  const [saved, setSaved] = useState<SavedFlyer[]>();
  const [cursor, setCursor] = useState<string>();
  const [startDate, setStartDate] = useState("");
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [review, setReview] = useState<{ file: Blob; filename: string }>();
  const [sourceIsSaved, setSourceIsSaved] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not prepare the flyer.");
    } finally {
      setBusy(false);
    }
  }

  async function openFile(file: Blob, filename: string, isSaved: boolean) {
    if (!/\.docx$/i.test(filename) || file.size > MAX_SAVED_FLYER_BYTES) {
      throw new Error("Choose a Word .docx flyer up to 4 MB.");
    }
    const { openRepeatTourFlyer } = await import("@/lib/epoch-ai/repeatTourFlyer");
    const flyer = await openRepeatTourFlyer(await file.arrayBuffer());
    setSource({ filename, file, flyer });
    setSourceIsSaved(isSaved);
    setStartDate(flyer.startDate);
    setChanges({});
    setReview(undefined);
  }

  async function loadSaved(next?: string) {
    const params = new URLSearchParams({ saved: "" });
    if (next) params.set("cursor", next);
    const response = await fetch(`${flyerEndpoint}?${params}`, { cache: "no-store" });
    if (!response.ok) throw await responseError(response, "Could not open Saved flyers.");
    const data: { flyers: SavedFlyer[]; cursor?: string } = await response.json();
    setSaved((previous) => next ? [...previous ?? [], ...data.flyers] : data.flyers);
    setCursor(data.cursor || undefined);
  }

  const differences = review && source ? source.flyer.changedDays(itinerary) : [];
  const updatedFields = source?.flyer.fields.filter(({ key, value }) => changes[key]?.trim() && changes[key].trim() !== value) ?? [];

  return (
    <div className={`mt-5 ${section}`}>
      <h3 className="font-semibold text-[#001F3F]">Repeat a tour</h3>
      <p>Start with a previous Glory Tours Word flyer. Choose the latest itinerary above to compare day-by-day text.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-56 flex-1 font-medium">
          Upload previous Word flyer
          <input className={input} type="file" accept=".docx" disabled={busy} onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void run(() => openFile(file, file.name, false));
          }} />
        </label>
        <button type="button" className={flyerButton} disabled={busy} onClick={() => void run(() => loadSaved())}>Open Saved flyers</button>
      </div>
      {saved && (
        <div className="rounded-lg border bg-white p-3">
          <h4 className="font-semibold">Saved flyers</h4>
          {!saved.length && <p className="mt-1">No Word flyers have been saved yet.</p>}
          {saved.length > 0 && <ul className="mt-1 divide-y">
            {saved.map(({ key, filename, uploadedAt }) => (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div><span className="break-all">{filename}</span>
                  <span className="ml-2 text-xs text-slate-500">{new Date(uploadedAt).toLocaleDateString()}</span></div>
                <button type="button" className={flyerButton} disabled={busy} onClick={() => void run(async () => {
                  const params = new URLSearchParams({ savedKey: key });
                  const response = await fetch(`${flyerEndpoint}?${params}`, { cache: "no-store" });
                  if (!response.ok) throw await responseError(response, "Could not open this flyer.");
                  await openFile(await response.blob(), filename, true);
                })}>Use flyer</button>
              </li>
            ))}
          </ul>}
          {cursor && <button type="button" className={flyerButton} disabled={busy} onClick={() => void run(() => loadSaved(cursor))}>Show older flyers</button>}
        </div>
      )}
      {source && <>
        <div className="flex flex-wrap items-center gap-3 border-t pt-3">
          <p className="break-all font-semibold">{source.filename}</p>
          {!sourceIsSaved && <button type="button" className={flyerButton} disabled={busy} onClick={() => void run(async () => {
            await saveWordFlyer(source.file, source.filename);
            setSourceIsSaved(true);
            setStatus("Original added to Saved flyers.");
          })}>Save original flyer</button>}
          <button type="button" className={flyerButton} disabled={busy} onClick={() => downloadFlyer(source.file, source.filename)}>Download original</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-medium">Departure date
            <input type="date" className={input} value={startDate} disabled={busy} onChange={(event) => {
              setStartDate(event.target.value);
              setReview(undefined);
            }} />
          </label>
          {source.flyer.fields.map(({ key, label, value }) => (
            <label className="font-medium" key={key}>{label}
              <input className={input} value={changes[key] ?? ""} placeholder={value} maxLength={350} disabled={busy}
                onChange={(event) => {
                  setChanges({ ...changes, [key]: event.target.value });
                  setReview(undefined);
                }} />
            </label>
          ))}
        </div>
        <div><button type="button" className={flyerButton} disabled={busy || !startDate} onClick={() => void run(async () => {
          const file = await source.flyer.revise(startDate, changes);
          const base = source.filename.replace(/(?:-\d{4}-\d{2}-\d{2})?\.docx$/i, "");
          setReview({ file, filename: `${base}-${startDate}.docx` });
        })}>Review revised flyer</button></div>
      </>}
      {review && source && <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
        <h4 className="font-semibold">Review before downloading</h4>
        {startDate !== source.flyer.startDate && <p>Departure moved to {startDate}. The travel dates and daily headings have been updated.</p>}
        {updatedFields.length > 0 && <ul className="list-disc pl-5">
          {updatedFields.map(({ key, label }) => <li key={key}>{label} — {changes[key]}</li>)}
        </ul>}
        <p>Check the prices, discounts and payment deadlines before sharing. Blank edits use the original values.</p>
        {differences.length > 0 && <details open>
          <summary className="font-medium">Itinerary differences to review in Word</summary>
          <ul className="list-disc pl-5">{differences.map((difference) => <li key={difference}>{difference}</li>)}</ul>
          <p>The Word draft uses the original route text.</p>
        </details>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={flyerButton} onClick={() => downloadFlyer(review.file, review.filename)}>Download revised Word flyer</button>
          <button type="button" className={flyerButton} disabled={busy} onClick={() => void run(async () => {
            await saveWordFlyer(review.file, review.filename);
            setStatus("Revised Word flyer saved as a new copy.");
          })}>Save revised flyer</button>
        </div>
      </div>}
      {busy && <p role="status">Working on the flyer…</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  );
}

type Photo = { place: string; image: string; source: string; license: string; author: string };
type CommonsImage = {
  index: number;
  title: string;
  imageinfo?: {
    mime?: string; thumburl?: string; descriptionurl?: string; size?: number;
    width?: number; height?: number; extmetadata?: Record<string, { value?: string }>;
  }[];
};

function httpsFrom(value: string | undefined, host: string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === `https://${host}` ? url.href : null;
  } catch {
    return null;
  }
}

async function publicPhotos(place: string, signal: AbortSignal): Promise<Photo[]> {
  const query = new URLSearchParams({
    action: "query", generator: "search", gsrnamespace: "6", gsrlimit: "35", gsrsearch: `${place} filetype:bitmap`,
    prop: "imageinfo", iiprop: "url|mime|size|extmetadata", iiurlwidth: "960",
    iiextmetadatafilter: "LicenseShortName|Artist|Restrictions|ObjectName|ImageDescription",
    format: "json", formatversion: "2", origin: "*",
  });
  const response = await fetch(`https://commons.wikimedia.org/w/api.php?${query}`, {
    credentials: "omit", signal, headers: { "Api-User-Agent": "EpochJourneysTourFlyers/1.0 (https://www.epochjourneys.com)" },
  });
  if (!response.ok) throw new Error("The destination photo search is unavailable. Try again or upload approved photos.");
  const data: { error?: unknown; query?: { pages?: CommonsImage[] } } = await response.json();
  if (data.error) throw new Error("The destination photo search is unavailable. Try again or upload approved photos.");
  const pages = data.query?.pages ?? [];
  return pages.sort((left, right) => left.index - right.index).flatMap((page) => {
    const info = page.imageinfo?.[0];
    const metadata = info?.extmetadata;
    const license = metadata?.LicenseShortName?.value?.trim();
    const image = httpsFrom(info?.thumburl, "upload.wikimedia.org");
    const source = httpsFrom(info?.descriptionurl, "commons.wikimedia.org");
    if (!license || !/^(?:CC0(?: 1\.0)?|Public domain)$/i.test(license) || !image || !source ||
        info?.mime !== "image/jpeg" || (info.width ?? 0) < 750 || (info.height ?? 0) < 350 ||
        metadata?.Restrictions?.value?.trim() || /(?:\bmap\b|\bflag\b|\blogo\b|\bdrawing\b|\bportrait\b|\billustration\b)/i.test(page.title)) return [];
    const author = new DOMParser().parseFromString(metadata?.Artist?.value ?? "", "text/html").body.textContent?.trim();
    return [{ place, image, source, license, author: author?.slice(0, 180) || "See source" }];
  });
}

function photoLocations(draft: TourFlyerDraft) {
  const cities = [...new Set(itineraryProcurementStays(draft.itinerary, draft.destinations.split(",")).map(({ city }) => city).filter(Boolean))];
  const locations = cities.length ? cities : draft.destinations.split(/[,;\n]/).map((place) => place.trim()).filter(Boolean);
  if (locations.length <= 4) return locations.join("\n");
  return Array.from({ length: 4 }, (_, index) => locations[Math.round(index * (locations.length - 1) / 3)]).join("\n");
}

export function DestinationBanner({ draft, makeBanner, onBannerChange }: {
  draft: TourFlyerDraft;
  makeBanner: (sources: string[]) => Promise<Blob>;
  onBannerChange: (banner: Blob | undefined) => void;
}) {
  const [places, setPlaces] = useState(() => photoLocations(draft));
  const [proposal, setProposal] = useState<{ file: Blob; photos: Photo[]; missing: string[] }>();
  const [preview, setPreview] = useState("");
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!proposal) return;
    const url = URL.createObjectURL(proposal.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [proposal]);

  async function search() {
    const requested = [...new Set(places.split(/\n|;/).map((place) => place.trim()).filter(Boolean))];
    if (requested.length < 1 || requested.length > 4) {
      setError("Enter one to four locations, one on each line.");
      return;
    }
    setSearching(true);
    setError("");
    setProposal(undefined);
    setApproved(false);
    onBannerChange(undefined);
    try {
      const signal = AbortSignal.timeout(12000);
      const alternatives = await Promise.all(requested.map((place) => publicPhotos(place, signal)));
      const used = new Set<string>();
      const selected: Photo[] = [];
      const missing: string[] = [];
      for (const [index, candidates] of alternatives.entries()) {
        let chosen = false;
        for (const photo of candidates.slice(0, 4)) {
          if (used.has(photo.image)) continue;
          try {
            await makeBanner([photo.image]);
            selected.push(photo);
            used.add(photo.image);
            chosen = true;
            break;
          } catch {
            // A candidate thumbnail may be missing or temporarily unavailable.
          }
        }
        if (!chosen) missing.push(requested[index]);
      }
      if (!selected.length) throw new Error("No usable public-domain or CC0 photos were found. Try a nearby landmark or upload approved photos.");
      const file = await makeBanner(selected.map(({ image }) => image));
      setProposal({ file, photos: selected, missing });
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not find destination photos.");
    } finally {
      setSearching(false);
    }
  }

  return <div className={`sm:col-span-2 ${section}`}>
    <label className="font-semibold text-[#001F3F]">Find photos for a destination banner
      <textarea className={input} rows={3} value={places} maxLength={300} disabled={searching}
        placeholder="One destination, city or landmark per line" onChange={(event) => {
          setPlaces(event.target.value); setProposal(undefined); setApproved(false); onBannerChange(undefined);
        }} />
    </label>
    <div><button type="button" className={flyerButton} disabled={searching || !places.trim()} onClick={() => void search()}>
      {searching ? "Finding photos…" : "Find photos and make banner"}
    </button></div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {proposal && preview && <>
      {/* This object URL is a local, user-reviewable JPEG. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={preview} width="1780" height="312" className="w-full rounded-lg" alt="Proposed destination banner" />
      {proposal.missing.length > 0 && <p>Photos could not be found for {proposal.missing.join(", ")}.</p>}
      <ul className="space-y-1">
        {proposal.photos.map((photo) => <li key={photo.source}>
          {photo.place} · {photo.author} · {photo.license} · <a className="underline" href={photo.source} target="_blank" rel="noreferrer">Source and license</a>
        </li>)}
      </ul>
      <div><button type="button" className={flyerButton} disabled={approved} onClick={() => {
        onBannerChange(proposal.file);
        setApproved(true);
      }}>{approved ? "Banner selected" : "Use this banner"}</button></div>
    </>}
  </div>;
}
