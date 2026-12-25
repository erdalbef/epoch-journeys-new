"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import {
  BrainCircuit, FileText, LoaderCircle, MessageSquareText,
  Search, ShieldCheck, Sparkles, X,
} from "lucide-react";
import type { EpochAiContextType as RecordKind } from "@/lib/epoch-ai/context";

import QuickSupplierRegistration from "./QuickSupplierRegistration";
import { requestSupplierProposal } from "./SupplierAiIntake";
import { supplierCommand } from "@/lib/epoch-ai/supplierRegistration";
import EntranceFeeTable from "./EntranceFeeTable";
import { feeQuestion,feeText,visitKey,type FeeList } from "@/lib/epoch-ai/entranceFees";
import { operationsQuestion, savedTourSearch } from "@/lib/epoch-ai/tourChat";
import { flyerRequestTour } from "@/lib/epoch-ai/tourFlyerDraft";
import DocumentConverter from "./DocumentConverter";
import SavedFinanceDocumentPicker, { type SavedFinanceDocument } from "./SavedFinanceDocumentPicker";

type Option = { id: string; label: string; detail: string };
type Message = { role: "user" | "assistant"; content: string; fees?:FeeList; tourVersion?:string; feeId?:number; feeTourId?:string };

const suggestions = [
  "Review all services for a saved tour",
  "Help me draft a practical 12-day Catholic pilgrimage itinerary with daily Mass and gentle walking.",
  "Review the selected supplier's hotel rates and point out any missing prices or reconfirmation risks.",
  "Review this quotation for pricing or service issues without changing its calculations.",
  "Summarize the attached document, extract key dates and costs, and identify items for approval.",
  "Review the selected accounting month. What needs attention before we send the package to our accountant?",
];

const recordSearch = {
  tour: { label: "Search saved tours", placeholder: "Tour name, code or city", empty: "saved tours", recent: "Recently updated tours" },
  supplier: { label: "Search suppliers", placeholder: "Hotel / supplier name", empty: "suppliers", recent: "Recently updated suppliers" },
  quote: { label: "Search quotations", placeholder: "Quote number, tour or destination", empty: "saved quotations", recent: "Recent quotations" },
  accounting: { label: "Search accounting months", placeholder: "YYYY or YYYY-MM", empty: "accounting months", recent: "Recent accounting months" },
} as const;

function SelectedTourDates({ id }: { id:string }) {
  const [label,setLabel] = useState("Checking itinerary dates…");
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ type:"tour", tourDates:id });
    async function readDates() {
      try {
        const response = await fetch("/api/admin/epoch-ai/context?"+params, {
          signal:controller.signal, cache:"no-store",
        });
        const result = response.ok ? await response.json() : null;
        if (!result || typeof result.dates !== "string") throw new Error("Date lookup failed");
        if (!controller.signal.aborted) setLabel(result.dates);
      } catch {
        if (!controller.signal.aborted) setLabel("Date lookup unavailable. Check the saved itinerary.");
      }
    }
    void readDates();
    return () => controller.abort();
  }, [id]);
  return <p role="status" className="mt-2 font-bold text-slate-900">{label}</p>;
}

export default function EpochAiWorkspace({ onFlyerRequest }: { onFlyerRequest?: (tour: string) => void }) {
  const [kind, setKind] = useState<RecordKind>("none");
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [selected, setSelected] = useState<Option | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchComplete, setSearchComplete] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchRequest = useRef<AbortController | null>(null);
  const [question, setQuestion] = useState("");
  const feeSequence = useRef(0);
  const [history, setHistory] = useState<Message[]>([]);
  const [document, setDocument] = useState<File | null>(null);
  const [savedDocument, setSavedDocument] = useState<SavedFinanceDocument | null>(null);
  const [supplierProposal,setSupplierProposal]=useState<Awaited<ReturnType<typeof requestSupplierProposal>>>();
  const intake=supplierCommand(question);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);

  function resetSearchResults() {
    searchRequest.current?.abort();
    searchRequest.current = null;
    setSearching(false);
    setSearchComplete(false);
    setSearchError("");
    setOptions([]);
  }

  async function findRecords(type: Exclude<RecordKind, "none">, query: string) {
    resetSearchResults();
    const request = new AbortController();
    searchRequest.current = request;
    setSearching(true);
    setSelected(null);
    setHistory([]);
    setError("");
    try {
      const params = new URLSearchParams({ type, q: query.trim() });
      const response = await fetch(`/api/admin/epoch-ai/context?${params}`, {
        cache: "no-store", signal: request.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload?.results)) {
        throw new Error(payload?.error || "Could not search records. Please try again.");
      }
      if (searchRequest.current === request) {
        setOptions(payload.results);
        setSearchComplete(true);
      }
    } catch (issue) {
      if (searchRequest.current === request) {
        setSearchError(issue instanceof Error ? issue.message : "Could not search records.");
      }
    } finally {
      if (searchRequest.current === request) {
        searchRequest.current = null;
        setSearching(false);
      }
    }
  }

  function changeKind(next: RecordKind) {
    setKind(next);
    setSearch("");
    if (next !== "none") {
      void findRecords(next, "");
      return;
    }
    resetSearchResults();
    setSelected(null);
    setHistory([]);
    setError("");
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError("");
    const file = event.target.files?.[0] ?? null;
    if (file && file.size > 6 * 1024 * 1024) {
      setError("Document limit is 6 MB. Please choose a smaller file.");
      setDocument(null);
      event.target.value = "";
      return;
    }
    setDocument(file);
    if (file) setSavedDocument(null);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const prompt = question.trim();
    if (prompt.length < 2 || busy) return;
    if(intake){
      if(kind!=="none"||savedDocument){
        setError("Clear the selected record before registering a supplier. Attach a PDF or Word document directly if needed.");
        return;
      }
      setBusy(true);setError("");
      try{
        setSupplierProposal(await requestSupplierProposal("private",prompt,document));
        setQuestion("");setDocument(null);
        if(uploadRef.current)uploadRef.current.value="";
      }catch(e){setError(e instanceof Error?e.message:"Could not prepare this supplier.");}
      finally{setBusy(false);}
      return;
    }
    const flyerTour = flyerRequestTour(prompt);
    if (flyerTour && onFlyerRequest && kind === "none" && !document && !savedDocument) {
      setQuestion("");
      setError("");
      onFlyerRequest(flyerTour);
      return;
    }
    if (kind === "none" && !document && !savedDocument && !history.length) {
      const term = savedTourSearch(prompt);
      if (term !== null) {
        setKind("tour");
        setSearch(term);
        void findRecords("tour",term);
        setError("Choose the saved tour in Record context, then send your question again. No AI request has been made.");
        return;
      }
    }
    if (kind !== "none" && !selected) {
      setError("Select a record from the results first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.set("message", prompt);
      data.set("history", JSON.stringify(history.slice(-8).map((item) => ({ role:item.role, content: item.fees ? "Entrance fee table displayed locally." : item.content.slice(0, 4000) }))));
      data.set("contextType", kind);
      data.set("contextId", selected?.id ?? "");
      if (document) data.set("document", document, document.name);
      if (savedDocument) data.set("savedDocumentId", savedDocument.id);
      const response = await fetch("/api/admin/epoch-ai/chat", { method: "POST", body: data });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Epoch AI request failed.");
      const reply = typeof payload.answer === "string" ? payload.answer : "";
      if (!reply) throw new Error("Epoch AI returned an empty response.");
      const newMessages: Message[] = [
        { role: "user", content: prompt },
        { role: "assistant", content: reply, fees:payload.fees, tourVersion:payload.tourVersion, feeId:payload.fees?++feeSequence.current:undefined, feeTourId:payload.fees?selected?.id:undefined },
      ];
      setHistory((current) => [...current, ...newMessages].slice(-12));
      setQuestion("");
      setDocument(null);
      if (uploadRef.current) uploadRef.current.value = "";
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Epoch AI request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-3 text-xl font-semibold text-[#0B1F3A]">
            <BrainCircuit aria-hidden="true" className="h-6 w-6 text-[#795820]" /> Chat &amp; Analysis
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">
            Ask questions, review records, analyze documents and prepare drafts. Attraction details are saved only after Admin approval. Chat does not change suppliers, quotations, bookings or accounting.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700">
          <ShieldCheck className="h-4 w-4 text-emerald-700" /> Admin only · Approval required to save
        </span>
      </div>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(270px,310px)_minmax(0,1fr)]">
        <aside className="space-y-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-[#001F3F]"><Search className="h-4 w-4" /> Record context</h2>
            <p className="mb-4 text-xs leading-relaxed text-slate-600">Choose a tour, supplier, quotation or accounting month to review. Accounting context shares dates, status and summary counts.</p>
            <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="epoch-context-type">Select source</label>
            <select id="epoch-context-type" disabled={busy} value={kind} onChange={(event) => changeKind(event.target.value as RecordKind)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="none">No record selected</option>
              <option value="tour">Saved tour itinerary</option>
              <option value="supplier">Supplier CRM</option>
              <option value="quote">Quotation</option>
              <option value="accounting">Accounting month</option>
            </select>
            {kind !== "none" && (
              <div className="mt-3 space-y-3">
                <form className="flex gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy && !searching) void findRecords(kind, search);
                }}>
                  <input disabled={busy} value={search}
                    onChange={(event) => { setSearch(event.target.value); resetSearchResults(); if(selected){setSelected(null);setHistory([]);} }}
                    aria-label={recordSearch[kind].label}
                    placeholder={recordSearch[kind].placeholder}
                    className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                  <button type="submit" disabled={searching || busy}
                    className={actionButtonClass("review")}>
                    {searching ? "Finding…" : "Find"}
                  </button>
                </form>
                {searchError && <p role="alert" className="text-xs text-red-700">{searchError}</p>}
                {searchComplete && !options.length && (
                  <p role="status" className="text-xs text-slate-600">
                    {search.trim()
                      ? `No ${recordSearch[kind].empty} match this search.`
                      : `There are no ${recordSearch[kind].empty} yet.`}
                  </p>
                )}
                {searchComplete && options.length > 0 && !search.trim() && (
                  <p className="text-xs font-semibold text-slate-600">{recordSearch[kind].recent}</p>
                )}
                {options.length > 0 && <div className="max-h-60 space-y-1 overflow-auto rounded-xl border border-slate-200 p-1">
                  {options.map((item) => (
                    <button key={item.id} type="button" onClick={() => { setSelected(item); resetSearchResults(); setHistory([]); setError(""); }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-100">
                      <span className="block text-xs font-semibold text-slate-800">{item.label}</span>
                      <span className="block text-[11px] text-slate-500">{item.detail}</span>
                    </button>
                  ))}
                </div>}
                {selected && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs">
                  <p className="font-bold text-emerald-900">Selected: {selected.label}</p>
                  <p className="mt-1 text-emerald-800">{selected.detail}</p>
                  {kind === "tour" && <>
                    <SelectedTourDates key={selected.id} id={selected.id} />
                    <p className="mt-2">Check the departure. Send shares the itinerary and tour details with OpenAI. Service questions also include planning details, Epoch checks and active CRM counts by city. Charges may apply.</p>
                    <p className="mt-2">Choose a question or type your own. Review before sending.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={actionButtonClass("review")} disabled={busy}
                      onClick={() => setQuestion(feeQuestion)}>Entrance fees</button>
                    <button type="button" className={actionButtonClass("review")} disabled={busy}
                      onClick={() => setQuestion("List recommended local guides only. One short line per visit with day, city and site. Skip arrival, transfer and overnight stops without visits.")}>Local guides</button>
                    <button type="button" className={actionButtonClass("review")} disabled={busy}
                      onClick={() => setQuestion("Which restaurants do we need by day and city? Separate hotel meals, local dinners and independent lunches. Flag boat meals, conflicting meal codes and half-board overlaps.")}>Restaurants &amp; meals</button>
                    <button type="button" className={actionButtonClass("review")} disabled={busy}
                      onClick={() => setQuestion(operationsQuestion)}>Review all tour services</button>
                    </div>
                  </>}
                  {kind === "accounting" && /^\d{4}-\d{2}$/.test(selected.label) && (
                    <a href={`/admin/accounting/${selected.label.replace("-", "/")}`}
                      className="mt-2 block font-semibold text-emerald-900 underline">
                      Open Monthly Accounting to review saved documents
                    </a>
                  )}
                  <button type="button" disabled={busy} onClick={() => { void findRecords(kind, search); }} className={actionButtonClass("review") + " mt-2"}>Change selection</button>
                </div>}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-[#001F3F]"><FileText className="h-4 w-4" /> Document intelligence</h2>
            <p className="mb-3 text-xs leading-relaxed text-slate-600">Attach one PDF, DOCX, XLSX, TXT, MD or CSV file (up to 6 MB). PDF pages are processed by the AI model; text files and office document contents are extracted first.</p>
            <input ref={uploadRef} type="file" accept=".pdf,.docx,.xlsx,.txt,.md,.csv" onChange={onFileChange}
              className="block w-full text-xs text-slate-700 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold" />
            {document && <button type="button" onClick={() => { setDocument(null); if (uploadRef.current) uploadRef.current.value = ""; }}
              className={actionButtonClass("secondary") + " mt-2"}><X className="h-3 w-3" /> Remove {document.name}</button>}
            <div className="mt-4 border-t pt-3">
              <SavedFinanceDocumentPicker selected={savedDocument} disabled={busy} onSelect={(item) => {
                setSavedDocument(item);
                if (item) {
                  setDocument(null);
                  if (uploadRef.current) uploadRef.current.value = "";
                  setError("");
                }
              }} />
            </div>
          </section>
          <DocumentConverter />
        </aside>

        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#F5EFE3] px-5 py-4">
            <div className="flex items-center gap-2 text-sm font-bold text-[#001F3F]"><MessageSquareText className="h-5 w-5" /> Assistant</div>
            <button type="button" onClick={() => { setHistory([]); setError(""); setSavedDocument(null); }} className={actionButtonClass("attention")}>New conversation</button>
          </div>
          <div className="max-h-[590px] min-h-[360px] space-y-4 overflow-y-auto p-5" aria-live="polite">
            {history.length === 0 ? (
              <div className="space-y-4">
                <div className="flex items-center gap-3 text-[#001F3F]"><Sparkles className="h-6 w-6" /><p className="font-semibold">What would you like Epoch AI to help with?</p></div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {suggestions.map((prompt) => <button type="button" key={prompt} disabled={busy} onClick={() => {
                    if(prompt==="Review all services for a saved tour") {
                      if(kind!=="tour")changeKind("tour");
                      setQuestion(operationsQuestion);
                      return;
                    }
                    setQuestion(prompt);
                  }}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm leading-relaxed text-slate-700 hover:border-[#AE8C4D] hover:bg-[#FBF8F2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">{prompt}</button>)}
                </div>
              </div>
            ) : history.map((item, index) => (
              <div key={item.feeId ? "fees-"+item.feeId : index} className={`max-w-[94%] rounded-xl px-4 py-3 text-sm leading-relaxed ${item.role === "user" ? "ml-auto bg-[#001F3F] text-white" : "border border-slate-200 bg-slate-50 text-slate-800"}`}>
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wide opacity-70">{item.role === "user" ? "You" : "Epoch AI"}</p>
                {item.fees?.rows.length && item.tourVersion && kind==="tour" && selected && item.feeTourId===selected.id ?
                  <EntranceFeeTable list={item.fees} tourId={selected.id} tourVersion={item.tourVersion}
                    onSaved={(before,after)=>setHistory(previous=>previous.map(entry=>{
                      if(!entry.fees || entry.feeTourId!==item.feeTourId || entry.tourVersion!==item.tourVersion)return entry;
                      const fees={...entry.fees,rows:entry.fees.rows.map(r=>visitKey(r)===visitKey(before)?{...after,day:r.day}:r)};
                      return {...entry,fees,content:feeText(fees)};
                    }))}/> :
                  <div className="whitespace-pre-wrap break-words">{item.content}</div>}
              </div>
            ))}
            {busy && <div className="flex items-center gap-2 text-xs text-slate-500"><LoaderCircle className="h-4 w-4 animate-spin" /> Reviewing your request...</div>}
          </div>
          {supplierProposal?<div className="border-t border-slate-200 p-4">
            <QuickSupplierRegistration fromChat={supplierProposal} closeChat={()=>{setSupplierProposal(undefined);setError("");}}/>
          </div>:<form onSubmit={(event) => void send(event)} className="border-t border-slate-200 p-4">
            {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
            <label htmlFor="epoch-ai-message" className="mb-2 block text-xs font-semibold text-slate-700">Your request</label>
            <p className="mb-2 text-xs text-slate-600">Try “Add supplier Avila Spaces in Lisbon for registered office and mail handling.”</p>
            <textarea disabled={busy} id="epoch-ai-message" value={question} onChange={(event) => setQuestion(event.target.value)}
              maxLength={5000} rows={3} placeholder="Ask about a supplier, quotation, itinerary or attached document..."
              className="w-full resize-y rounded-xl border border-slate-300 px-3 py-3 text-sm outline-none focus:border-[#001F3F]" />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-lg text-[11px] text-slate-500">{intake?"Prepare sends this request and any attached PDF or DOCX to OpenAI for review. Remove bank and personal details. No CRM changes until approval.":"Clicking Send shares your request, selected record and attached document with the configured AI provider. Review outputs before business use."}</p>
              <button type="submit" disabled={busy || question.trim().length < 2}
                className={actionButtonClass("review")}>
                {busy ? "Analyzing..." : intake?"Prepare supplier with Epoch AI":"Send to Epoch AI"}
              </button>
            </div>
          </form>}
        </div>
      </div>
    </div>
  );
}
