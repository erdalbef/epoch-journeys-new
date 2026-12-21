"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import ImportChecks from "./ImportChecks";
import { importSummary, prepareReview, type ReviewState } from "@/lib/epoch-ai/importReview";
import { useEffect, useMemo, useState } from "react";
import EpochAiWorkspace from "./EpochAiWorkspace";
import EpochFinanceReview from "./EpochFinanceReview";
import PilgrimageDevelopment from "./PilgrimageDevelopment";
import DestinationStudy from "./DestinationStudy";
import EpochItineraryAssistant from "./EpochItineraryAssistant";
import EpochPilgrimageStoryAssistant from "./EpochPilgrimageStoryAssistant";
import EpochTourDocumentImport from "./EpochTourDocumentImport";
import EpochTourFlyers, { type FlyerSearch } from "./EpochTourFlyers";
import type { TourImportDraft } from "@/lib/epoch-ai/tourImportDraft";
import type { PilgrimageStoryDraft } from "@/lib/epoch-ai/pilgrimageStoryDraft";
import { correctTourDraftWeekdays } from "@/lib/epoch-ai/tourDraftWeekdays";

import { validSource, type JourneySource } from "@/lib/epoch-ai/journeyDesigner";

type Tab = "ideas" | "chat" | "finance" | "import" | "itinerary" | "story" | "flyers";

const tabs: { id: Tab; label: string }[] = [
  { id: "chat", label: "Chat & Analysis" },
  { id: "ideas", label: "Pilgrimage Development" },
  { id: "finance", label: "Finance Review" },
  { id: "import", label: "Tour Import" },
  { id: "itinerary", label: "Itinerary Builder" },
  { id: "story", label: "Pilgrimage Story" },
  { id: "flyers", label: "Tour Flyers" },
];

const DRAFT_STORAGE_KEY = "epoch-ai-working-draft-v1";

type StoredDraft = {
  revise?: boolean;
  journeySource?: JourneySource | null;
  version: 1;
  title: string;
  duration: number;
  destinations: string;
  arrivalCity: string;
  departureCity: string;
  itinerary: string;
  overview: string;
};

function isStoredDraft(value: unknown): value is StoredDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;

  return (
    draft.version === 1 &&
    (draft.journeySource == null || validSource(draft.journeySource)) &&
    (draft.revise === undefined || typeof draft.revise === "boolean") &&
    typeof draft.title === "string" &&
    draft.title.length <= 180 &&
    typeof draft.duration === "number" &&
    Number.isInteger(draft.duration) &&
    draft.duration >= 1 &&
    draft.duration <= 40 &&
    typeof draft.destinations === "string" &&
    draft.destinations.length <= 2000 &&
    typeof draft.arrivalCity === "string" &&
    draft.arrivalCity.length <= 120 &&
    typeof draft.departureCity === "string" &&
    draft.departureCity.length <= 120 &&
    typeof draft.itinerary === "string" &&
    draft.itinerary.length <= 24000 &&
    typeof draft.overview === "string" &&
    draft.overview.length <= 5000
  );
}
export default function EpochAiSuite() {
  const [tab, setTab] = useState<Tab>("chat");
  const [flyerSearch, setFlyerSearch] = useState<FlyerSearch | null>(null);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState(12);
  const [destinations, setDestinations] = useState("");
  const [arrivalCity, setArrivalCity] = useState("");
  const [departureCity, setDepartureCity] = useState("");
  const [itinerary, setItinerary] = useState("");
  const [overview, setOverview] = useState("");
  const [revise, setRevise] = useState(false);
  const [importedTour, setImportedTour] = useState<JourneySource | null>(null);
  const [searchState,setSearchState]=useState<ReviewState|null>(null);
  const [reviewVersion,setReviewVersion]=useState(0);
  function invalidateReview(){
    setSearchState(null);
    setReviewVersion(x=>x+1);
  }
  const activeReview=useMemo(()=>importedTour&&Number.isInteger(duration)&&duration>=1&&duration<=40?
    searchState??prepareReview({itinerary,duration,arrivalCity,departureCity,destinations:destinations.split(", "),dayOnePattern:importedTour.dayOnePattern}):null,
    [importedTour,searchState,itinerary,duration,arrivalCity,departureCity,destinations]);
  const [journeyVersion, setJourneyVersion] = useState(0);

  function openJourney(action: "create" | "import" | "suggest") {
    if (action !== "import") setRevise(action === "suggest");
    setTab(action === "import" ? "import" : "itinerary");
    requestAnimationFrame(() => {
      const panel = document.getElementById("journey-" + action);
      panel?.focus({preventScroll:true});
      panel?.scrollIntoView({block:"start"});
    });
  }
  const [story, setStory] = useState<PilgrimageStoryDraft | null>(null);

  const [draftLoaded, setDraftLoaded] = useState(false);
  const [storageStatus, setStorageStatus] = useState("");
  const [savingTour, setSavingTour] = useState(false);
  const [tourSaveResult, setTourSaveResult] = useState<{ message: string; tourId?: string } | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);

        if (isStoredDraft(parsed)) {
          setTitle(parsed.title);
          setDuration(parsed.duration);
          setDestinations(parsed.destinations);
          setArrivalCity(parsed.arrivalCity);
          setDepartureCity(parsed.departureCity);
          setItinerary(parsed.itinerary);
          setOverview(parsed.overview);
          setRevise(Boolean(parsed.journeySource) || parsed.revise === true);
          setImportedTour(parsed.journeySource ?? null);
          setJourneyVersion(v => v+1);
          setStorageStatus("Working draft restored from this browser.");
        } else {
          setStorageStatus("Saved draft format was not recognized.");
        }
      }
    } catch {
      setStorageStatus("Browser draft recovery is unavailable.");
    } finally {
      setDraftLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!draftLoaded) return;

    try {
      if (
        !title.trim() &&
        !destinations.trim() &&
        !arrivalCity.trim() &&
        !departureCity.trim() &&
        !itinerary.trim() &&
        !overview.trim()
      ) {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
        return;
      }

      const draft: StoredDraft = {
        version: 1,
        journeySource: importedTour,
        revise,
        title,
        duration,
        destinations,
        arrivalCity,
        departureCity,
        itinerary,
        overview,
      };

      window.localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify(draft),
      );
      setStorageStatus("Working draft saved in this browser.");
    } catch {
      setStorageStatus("Unable to save draft in this browser.");
    }
  }, [
    draftLoaded,
    importedTour,
    revise,
    title,
    duration,
    destinations,
    arrivalCity,
    departureCity,
    itinerary,
    overview,
  ]);

  function clearWorkingDraft() {
    if (!window.confirm(
      "Clear the temporary Epoch AI working draft from this browser? This cannot be undone."
    )) return;

    setTitle("");
    setDuration(12);
    setDestinations("");
    setArrivalCity("");
    setDepartureCity("");
    setItinerary("");
    setOverview("");
    invalidateReview();
    setImportedTour(null);
    setJourneyVersion(v => v+1);
    setRevise(false);
    setStory(null);
    setTourSaveResult(null);

    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      setStorageStatus("Working draft cleared.");
    } catch {
      setStorageStatus("Unable to clear stored draft.");
    }
  }
  function applyImport(draft: TourImportDraft,review?:ReviewState) {
    setReviewVersion(x=>x+1);
    setSearchState(review??null);
    setTitle(draft.title);
    setDuration(draft.duration);
    setDestinations(draft.destinations.join(", "));
    setArrivalCity(draft.arrivalCity);
    setDepartureCity(draft.departureCity);
    setItinerary(draft.itinerary);
    setOverview(draft.overviewItinerary);
    setImportedTour({dayOnePattern:draft.dayOnePattern,hotelNights:draft.hotelNights});
    setJourneyVersion(v => v+1);
    setRevise(true);
    setStory(null);
    setTourSaveResult(null);
    setTab("itinerary");
  }

  function applyItinerary(nextItinerary: string, nextOverview: string) {
    invalidateReview();
    setItinerary(nextItinerary);
    setOverview(nextOverview);
    setTourSaveResult(null);
    setStory(null);
  }

  async function saveTourDraft() {
    const corrected = correctTourDraftWeekdays(itinerary);
    const weekdayNote = corrected.corrections
      ? `\n\nCorrect ${corrected.corrections} weekday labels using the dates in the itinerary.`
      : "";
    if (!window.confirm(`Save “${title.trim()}” as an unpublished tour in Admin Tours?${weekdayNote}`)) return;

    setSavingTour(true);
    setTourSaveResult(null);
    if(itinerary!==corrected.text)invalidateReview();
    setItinerary(corrected.text);
    try {
      const response = await fetch("/api/admin/epoch-ai/tour-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation: "SAVE_TOUR_DRAFT",
          title, duration, destinations, arrivalCity, departureCity,
          itinerary: corrected.text, overview,
        }),
      });
      const result = await response.json() as { error?: string; message?: string; tourId?: string };
      setTourSaveResult({
        message: response.ok ? "Unpublished tour draft saved in Admin Tours." :
          result.error || result.message || "The tour draft could not be saved.",
        tourId: result.tourId,
      });
    } catch {
      setTourSaveResult({ message: "The save result could not be confirmed. Check Admin Tours before trying again." });
    } finally {
      setSavingTour(false);
    }
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <p role="status" className="text-xs text-slate-600">
          {storageStatus || "Working draft is temporary and browser-local."}
        </p>
        <button
          type="button"
          onClick={clearWorkingDraft}
          disabled={savingTour}
          className={actionButtonClass("danger")}
        >
          Clear Draft
        </button>
      </div>
      {(tab === "chat" || tab === "import" || tab === "itinerary") && (
        <section aria-label="Journey Designer" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-bold text-[#001F3F]">Journey Designer</h2>
          <p className="mt-1 text-sm text-slate-600">{importedTour
            ? "Your import is protected. Review local suggestions or edit the working copy."
            : itinerary.trim() ? "Review the working itinerary or prepare a separate proposal."
            : "Start with a pilgrimage idea, a Word or PDF itinerary, or paste a program in Itinerary Builder."}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={!draftLoaded || Boolean(importedTour)}
              className={actionButtonClass(itinerary.trim() ? "secondary" : "review")}
              onClick={() => openJourney("create")}>Create itinerary</button>
            <button type="button" disabled={!draftLoaded}
              className={actionButtonClass("review")} onClick={() => openJourney("import")}>Import itinerary</button>
            <button type="button" disabled={!draftLoaded || !itinerary.trim()}
              className={actionButtonClass("review")} onClick={() => openJourney("suggest")}>Suggest improvements</button>
          </div>
          <DestinationStudy />
          <p className="mt-2 text-xs text-slate-600">These shortcuts open the tools. AI runs only when you request analysis or a proposal.</p>
        </section>
      )}
      <nav
        aria-label="Epoch AI tools"
        className="flex flex-wrap gap-2 rounded-2xl border border-slate-300 bg-slate-50 p-3 shadow-sm"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
            className={
              "min-h-11 rounded-xl border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A] " +
              (tab === item.id
                ? "border-[#0B1F3A] bg-[#0B1F3A] text-white shadow-sm ring-2 ring-[#C6A15B] ring-offset-1"
                : "border-slate-300 bg-white text-slate-800 hover:border-[#AE8C4D] hover:bg-[#FBF8F2]")
            }
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className={tab==="ideas"?"":"hidden"}>
        <PilgrimageDevelopment />
      </div>
      {tab !== "ideas" && tab !== "finance" && tab !== "flyers" && <p className="text-sm text-slate-600">
        Applying a proposal updates the browser working draft. Save as Tour Draft
        creates an unpublished record in Admin Tours after your confirmation.
      </p>}

      <div className={tab === "chat" ? "" : "hidden"}>
        <EpochAiWorkspace onFlyerRequest={(query) => {
          setFlyerSearch({ query });
          setTab("flyers");
        }} />
      </div>

      <div className={tab === "finance" ? "" : "hidden"}>
        <EpochFinanceReview />
      </div>

      <div id="journey-import" tabIndex={-1} className={tab === "import" ? "scroll-mt-24" : "hidden"}>
        <EpochTourDocumentImport onApply={applyImport} workingDraftMode />
      </div>

      <div className={tab === "itinerary" ? "space-y-4" : "hidden"}>
        <form
          className="space-y-4"
          onSubmit={(event) => event.preventDefault()}
        >
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 id="journey-create" tabIndex={-1} className="mb-3 scroll-mt-24 font-bold text-[#001F3F]">
              01 · Tour identity
            </h2>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Tour title
                <input
                  name="title"
                  value={title}
                  onChange={(e) => {invalidateReview();setTitle(e.target.value);}}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>

              <label className="text-sm">
                Duration (days)
                <input
                  name="duration"
                  type="number"
                  min={2}
                  max={30}
                  value={duration}
                  onChange={(e) => {invalidateReview();setDuration(Number(e.target.value));}}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>

              <label className="text-sm">
                Arrival city
                <input
                  name="arrivalCity"
                  value={arrivalCity}
                  onChange={(e) => {invalidateReview();setArrivalCity(e.target.value);}}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>

              <label className="text-sm">
                Departure city
                <input
                  name="departureCity"
                  value={departureCity}
                  onChange={(e) => {invalidateReview();setDepartureCity(e.target.value);}}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
            </div>

            <label className="mt-3 block text-sm">
              Destinations
              <input
                name="destinations"
                value={destinations}
                onChange={(e) => {invalidateReview();setDestinations(e.target.value);}}
                className="mt-1 w-full rounded border p-2"
              />
            </label>
          </div>

          {activeReview&&<ImportChecks key={reviewVersion} review={activeReview} duration={duration} change={setSearchState}/>}
          <EpochItineraryAssistant
            importContext={activeReview?importSummary(activeReview,duration):undefined}
            key={journeyVersion}
            journeyIdentity={JSON.stringify([title,arrivalCity,departureCity,destinations,duration])}
            workingDraftMode
            revisionMode={revise}
            onRevisionModeChange={setRevise}
            importedTour={importedTour}
            currentItinerary={itinerary}
            currentOverview={overview}
            isPublished={false}
            tourDuration={duration}
            onApply={applyItinerary}
          />

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="font-bold text-[#001F3F]">
              Editable Working Draft
            </h2>
            <p className="text-sm text-slate-600">
              Review and edit the working copy here. Browser recovery may retain it on this device.
              Saving in Admin Tours requires separate approval.
            </p>
            <label className="block text-sm font-medium">
              Day-by-day itinerary
              <textarea
                value={itinerary}
                onChange={(event) => {
                  invalidateReview();
                  setItinerary(event.target.value);
                  setStory(null);
                }}
                rows={12}
                className="mt-2 w-full rounded-lg border p-3 font-normal"
                placeholder="Enter or import the day-by-day itinerary."
              />
            </label>
            <label className="block text-sm font-medium">
              Journey overview
              <textarea
                value={overview}
                onChange={(event) => {
                  setOverview(event.target.value);
                  setStory(null);
                }}
                rows={4}
                className="mt-2 w-full rounded-lg border p-3 font-normal"
                placeholder="Optional journey overview."
              />
            </label>
          </div>
        </form>
      </div>

      <div className={tab === "story" ? "space-y-4" : "hidden"}>
        <EpochPilgrimageStoryAssistant
          title={title}
          duration={duration}
          destinations={destinations}
          itinerary={itinerary}
          onApply={setStory}
        />

        {story && (
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="font-bold">Applied story draft</h3>
            <p className="mt-2 font-semibold">{story.subtitle}</p>
            <p className="mt-2 text-sm">{story.overview}</p>
            <p className="mt-2 text-sm">
              Saved only in browser memory for this session.
            </p>
          </div>
        )}
      </div>

      <div className={tab === "flyers" ? "" : "hidden"}>
        <EpochTourFlyers request={flyerSearch} workingSource={{ title, destinations, itinerary, inclusions: "", photos: [] }} />
      </div>

      {tab !== "ideas" && tab !== "chat" && tab !== "flyers" && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-[#001F3F]">
            Current working draft
          </h2>

          <p className="mt-2 text-sm">
            {title || "Untitled pilgrimage"} — {duration} days
          </p>

          <p className="mt-1 text-sm text-slate-600">
            {destinations || "Destinations not entered"}
          </p>

          <details className="mt-3">
            <summary className="cursor-pointer font-semibold">
              Review itinerary and overview
            </summary>

            <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-sans text-sm">
              {itinerary || "No itinerary loaded yet."}
            </pre>

            {overview && (
              <p className="mt-3 whitespace-pre-wrap text-sm">
                {overview}
              </p>
            )}
          </details>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={savingTour || !draftLoaded || title.trim().length < 3 || !destinations.trim() || itinerary.trim().length < 40}
              onClick={() => void saveTourDraft()}
              className={actionButtonClass("confirm")}
            >
              {savingTour ? "Saving…" : "Save as Tour Draft"}
            </button>
            {tourSaveResult && <p role="status" className="text-sm">
              {tourSaveResult.message}
              {tourSaveResult.tourId && (
                <>{" "}<a className="text-blue-700 underline" href={`/admin/tours/${encodeURIComponent(tourSaveResult.tourId)}/edit`}>Open tour</a></>
              )}
            </p>}
          </div>
        </section>
      )}
    </div>
  );
}
