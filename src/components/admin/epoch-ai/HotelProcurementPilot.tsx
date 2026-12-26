"use client";
import {massDay,type MassSuggestions} from "@/lib/epoch-ai/hotelChurchPlan";
import {rankShortlist} from "@/lib/epoch-ai/hotelShortlist";
import {discoveryIdentity,isDetailPage, reviewedHotel} from "@/lib/epoch-ai/hotelResearchSources";
import {churchDecisionKey, stayForHotelDraft, combineResearch, draftHotel, propertyMatches, registrationIssues, restoreStay, stayMarker,
  toggleQuote, type QuoteSelection} from "@/lib/epoch-ai/hotelProcurementReview";
import {safePublicUrl} from "@/lib/epoch-ai/hotelWebResearch";
import HotelContactReview from "./HotelContactReview";
import { contactLead, additionalContacts, hotelPhone, propertyKey } from "@/lib/epoch-ai/hotelContactReview";
import StandardReview from "@/components/admin/epoch-ai/StandardReview";
import SupplierDocumentImport from "@/components/admin/epoch-ai/SupplierDocumentImport";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import HotelInquiryWorkspace from "./HotelInquiryWorkspace";
import RecordManualHotelOffer from "./RecordManualHotelOffer";
import ResearchHotelManualInquiry from "./ResearchHotelManualInquiry";
import OfficialHotelPageResearch from "./OfficialHotelPageResearch";
import HotelSupplierResearchCard from "./HotelSupplierResearchCard";
import HotelCrmDraftEntries from "./HotelCrmDraftEntries";
import { hotelCrmEntryKey, type HotelCrmEntry } from "@/lib/epoch-ai/hotelCrmProfile";
import { hotelResearchSearchUrl, compareLeadToCrm } from "@/lib/epoch-ai/hotelDiscoveryLeads";
import type { HotelEvidenceReport } from "@/lib/epoch-ai/hotelEvidenceResearch";
import { hotelEvidenceSummary, rankHotelResearchCandidates } from "@/lib/epoch-ai/hotelProcurementRecommendations";
import { meetsHotelGuestRatingMinimum, summarizeHotelEvidence, stableHotelIdentity, type HotelBrief } from "@/lib/epoch-ai/hotelExecutiveBrief";
import { buildSuitabilityReview } from "@/lib/epoch-ai/hotelSuitabilityReview";
import { leadEvidence, screenGroupCapacity } from "@/lib/epoch-ai/hotelLeadScreening";
import { assessHotelCoverage, matchHotelCrmRecords, reviewHotelCandidates } from "@/lib/epoch-ai/hotelDiscoveryReview";
import { validHotelResearchLocation, type DiscoveredHotelLead } from "@/lib/epoch-ai/hotelWebResearch";
import { publishedHotelVerification } from "@/lib/epoch-ai/hotelPublicVerification";
import { hotelResearchForm, type HotelResearchContactFields } from "@/lib/epoch-ai/hotelResearchForm";
import { type HotelCapacityCandidate, type StructuredHotelResearch } from "@/lib/epoch-ai/hotelStructuredResearch";
import type { HotelSupplierResearch } from "@/lib/epoch-ai/hotelSupplierResearch";
import type { HotelOfficialSiteCandidate } from "@/lib/epoch-ai/hotelOfficialSiteSelection";
import type { OfficialPageExtraction } from "@/lib/epoch-ai/hotelOfficialPageExtraction";
import { contactEmail, createProcurementStay, initialProcurementStays, inquiry, searchCrmHotels, nights, type HotelContact, type ProcurementStay, type Stay } from "@/lib/epoch-ai/hotelProcurement";
import { hotelProcurementScheduleStays, type HotelProcurementSchedule } from "@/lib/epoch-ai/hotelProcurementSchedule";
import { hotelStayCountry } from "@/lib/epoch-ai/hotelStayCities";

export default function HotelProcurementPilot({
  tourId, destinations, itinerary, hotels, savedSchedule,
}: {
  tourId: string;
  destinations: string[];
  itinerary: string | null;
  hotels: HotelContact[];
  savedSchedule: HotelProcurementSchedule | null;
}) {
  const router = useRouter();
  const [stays,setStays]=useState<ProcurementStay[]>(() => savedSchedule
    ? savedSchedule.stays.map((stay, id) => ({ ...stay, id }))
    : initialProcurementStays(tourId, destinations, itinerary));
  const [schedule, setSchedule] = useState(savedSchedule);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [active,setActive]=useState(stays[0]?.id ?? -1);
  const tabKey = "epoch:procurement:stay:" + tourId;
  const [initialStays] = useState(stays);
  const [restored,setRestored] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved = restoreStay(initialStays, window.sessionStorage.getItem(tabKey));
        if (saved !== undefined) setActive(saved);
      } catch { /* Browser storage may be unavailable. */ }
      setRestored(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [tabKey,initialStays]);
  useEffect(() => {
    if (!restored) return;
    const index = stays.findIndex(item => item.id === active);
    try {
      if (index < 0) window.sessionStorage.removeItem(tabKey);
      else window.sessionStorage.setItem(tabKey, JSON.stringify({index,marker:stayMarker(stays[index])}));
    } catch { /* Switching stays still works without storage. */ }
  }, [active,stays,tabKey,restored]);
  const nextStayId = useRef(stays.length);
  const activeStay = stays.find(item => item.id === active);
  const ferry = activeStay?.ferry;
  const [churchUnavailable,setChurchUnavailable]=useState<Record<number,string>>({});
  const [churchResults,setChurchResults]=useState<Record<string,{busy?:boolean;error?:string;result?:MassSuggestions}>>({});
  const massDate=activeStay?.massDate || activeStay?.checkIn || "";
  const calendarDay=massDay(massDate);
  const [researchCountry,setResearchCountry]=useState<Record<number,string>>({});
  const churchKey=JSON.stringify([tourId,active,activeStay?.city,researchCountry[active]??activeStay?.country,massDate]);
  const churchState=churchResults[churchKey];
  const churchResult=churchState?.result;
  const conflict=Boolean(churchResult?.existing.length || calendarDay?.blocked);
  const stay = !ferry && activeStay ? stayForHotelDraft(activeStay,conflict?undefined:churchUnavailable[active]) : undefined;
  const pendingMassPlan = Boolean(activeStay?.massRoom && !stay?.massRoom);
  function chooseMassVenue(fallback:boolean) {
    if (!activeStay || ferry || (fallback && (conflict || churchState?.busy))) return;
    setChurchUnavailable(previous=>({...previous,[active]:fallback?churchDecisionKey(activeStay):""}));
    update("massRoom",fallback);
  }
  const [crmSearch,setCrmSearch]=useState<Record<number,string>>({});
  const [contactMode, setContactMode] = useState<Record<number, boolean>>({});
  const [openedInquiry, setOpenedInquiry] = useState<Record<number,string>>({});
  const [supplierId,setSupplierId]=useState<Record<number,string>>({});
  const [leadByStay,setLeadByStay]=useState<Record<number,string>>({});
  const [manualLead,setManualLead]=useState<Record<number,string>>({});
  const [addedHotels,setAddedHotels]=useState<Record<string,string[]>>({});

  const [contactEdits,setContactEdits]=useState<Record<string,Partial<HotelResearchContactFields>>>({});
  const [crmEntriesByHotel, setCrmEntriesByHotel] = useState<Record<string, HotelCrmEntry[]>>({});
  const [includedCrmEntries, setIncludedCrmEntries] = useState<Record<string, string[]>>({});
  const [facilitiesSource,setFacilitiesSource]=useState<Record<string,string>>({});
  const [reviewedContact,setReviewedContact]=useState<Record<string,string>>({});
  const [reviewedFacilitiesSource,setReviewedFacilitiesSource]=useState<Record<string,string>>({});
  const [checkStatus,setCheckStatus]=useState<Record<string,Record<string,boolean>>>({});
  const countryForCity:Record<string,string>={"Sarajevo":"Bosnia and Herzegovina","Kotor Bay":"Montenegro","Tirana":"Albania","Ohrid":"North Macedonia","Pristina":"Kosovo","Skopje":"North Macedonia","Belgrade":"Serbia"};
  const publicEvidenceChecklist = ["4-star standard verified", "Walk-in showers and lifts confirmed", "Coach access and parking confirmed", "Porterage confirmed"];
  const hotelConfirmationChecklist = ["Coach unloading route reviewed","Group porterage scope reviewed","Entrance and room access reviewed","Meal schedule reviewed","Tax and extras reviewed", "Room allotment confirmed", "Group dinners and beverages confirmed", "Private Mass room confirmed where required"];

  const [,setCopyStatus]=useState("");
  const [crmSaveStatusByHotel,setCrmSaveStatusByHotel]=useState<Record<string,string>>({});
  const [crmSaving,setCrmSaving]=useState(false);
  const [savedSupplierByHotel,setSavedSupplierByHotel]=useState<Record<string,string>>({});
  const [inventoryConflicts,setInventoryConflicts]=useState<Record<number,string[]>>({});
  const [capacityByStay,setCapacityByStay]=useState<Record<number,Record<string,HotelCapacityCandidate>>>({});
  const [foundByStay,setFoundByStay]=useState<Record<number,DiscoveredHotelLead[]>>({});
  const [destinationResearchByStay,setDestinationResearchByStay]=useState<Record<number,boolean>>({});
  const destinationResearchLoading = Boolean(destinationResearchByStay[active]);
  const destinationRequests = useRef(new Map<number, AbortController>());
  const [destinationResearchError,setDestinationResearchError]=useState<Record<number,string>>({});
  const [destinationResearchAt,setDestinationResearchAt]=useState<Record<number,string>>({});
  const [selectedForQuotes,setSelectedForQuotes]=useState<Record<number,QuoteSelection[]>>({});
  const [profilesByStay,setProfilesByStay]=useState<Record<number,Record<string,HotelSupplierResearch>>>({});
  function compareDraft(choice: QuoteSelection, checked: boolean) {
    setSelectedForQuotes(prev => ({...prev,[active]:toggleQuote(prev[active] ?? [], choice, checked)}));
  }
  const [showQuoteDrafts,setShowQuoteDrafts]=useState(false);
  const researchDetailsRef=useRef<HTMLDetailsElement|null>(null);
  const [briefsByStay,setBriefsByStay]=useState<Record<number,Record<string,HotelBrief>>>({});
  const [evidenceReports,setEvidenceReports]=useState<Record<string,HotelEvidenceReport>>({});
  const [structuredResearchByKey,setStructuredResearchByKey]=useState<Record<string,StructuredHotelResearch>>({});
  const [officialSitesByKey,setOfficialSitesByKey]=useState<Record<string,HotelOfficialSiteCandidate[]>>({});
  const [evidenceErrors,setEvidenceErrors]=useState<Record<string,string>>({});
  const [supplierResearchByKey,setSupplierResearchByKey]=useState<Record<string,HotelSupplierResearch>>({});
  const [officialContacts,setOfficialContacts]=useState<Record<string,OfficialPageExtraction>>({});
  const [partialResearchByKey,setPartialResearchByKey]=useState<Record<string,boolean>>({});
  const [evidenceLoading,setEvidenceLoading]=useState<Record<string,boolean>>({});
  const requestsForHotelEvidence = useRef(new Set<string>());
  const country = (researchCountry[active] ?? stay?.country ?? countryForCity[stay?.city ?? ""] ?? hotelStayCountry(stay?.city ?? "") ?? "").trim();
  const locationReady = validHotelResearchLocation(stay?.city, country);
  const locationKey = (name: string) =>
    JSON.stringify([active, stay?.city, country, name.trim().toLocaleLowerCase()]);

  async function readResearchJson<T>(response: Response): Promise<T> {
    const contentType = response.headers.get("content-type") || "";

    if (!contentType.toLowerCase().includes("application/json")) {
      throw new Error(
        `Hotel research server returned HTTP ${response.status} instead of JSON. Check server logs.`
      );
    }

    try {
      return await response.json() as T;
    } catch {
      throw new Error(
        `Hotel research returned an invalid JSON response (HTTP ${response.status}).`
      );
    }
  }
  const validMassDate=Boolean(calendarDay && stay && stay.checkIn<=massDate && massDate<=stay.checkOut && stay.checkIn<stay.checkOut);
  async function suggestChurch() {
    if(!stay || !validMassDate || !locationReady || churchState?.busy || calendarDay?.blocked)return;
    setChurchResults(prev=>({...prev,[churchKey]:{busy:true,result:prev[churchKey]?.result}}));
    try{
      const response=await fetch("/api/admin/epoch-ai/hotel-research/church",{
        method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
        body:JSON.stringify({tourId,city:stay.city.trim(),country,date:massDate})
      });
      const result=await readResearchJson<MassSuggestions & {error?:string}>(response);
      if(!response.ok || !Array.isArray(result.choices) || !Array.isArray(result.english) || !Array.isArray(result.existing))throw new Error(result.error);
      if(result.existing.length || result.blocked) {
        const key=churchDecisionKey(stay);
        setChurchUnavailable(prev=>prev[active]===key ? {...prev,[active]:""} : prev);
      }
      setChurchResults(prev=>({...prev,[churchKey]:{result}}));
    }catch{
      setChurchResults(prev=>({...prev,[churchKey]:{result:prev[churchKey]?.result,
        error:"Church check failed. Review Mass arrangements or retry before choosing a venue."}}));
    }
  }
  async function researchDestinationHotels(){
    if (!stay || !locationReady || destinationRequests.current.has(active)) return;

    const request = new AbortController();
    destinationRequests.current.set(active, request);
    setDestinationResearchByStay(previous => ({...previous, [active]: true}));
    setDestinationResearchError(previous => ({...previous, [active]: ""}));
    try {
      const knownNames = [...new Set(reviewHotelCandidates(stay, hotels).map(hotel => hotel.name))].slice(0, 12);
      const res = await fetch("/api/admin/epoch-ai/hotel-research/shortlist", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({city: stay.city.trim(), country, knownNames}),
        signal: request.signal
      });
      const body = await readResearchJson<{error?:string;discovered?:DiscoveredHotelLead[];profiles?:Record<string,HotelSupplierResearch>;reports?:Record<string,HotelEvidenceReport>;briefs?:Record<string,HotelBrief>;capacities?:Record<string,HotelCapacityCandidate>;conflictingCounts?:string[];errors?:string[]}>(res);
      if (request.signal.aborted) return;
      if (!res.ok) throw Error(body.error || "Research unavailable");

      setProfilesByStay(previous => ({...previous, [active]: body.profiles ?? {}}));
      setFoundByStay(previous => ({...previous, [active]: body.discovered || []}));
      setBriefsByStay(previous => ({...previous, [active]: body.briefs || {}}));
      setInventoryConflicts(previous => ({...previous,[active]:body.conflictingCounts ?? []}));
      setCapacityByStay(previous => ({...previous, [active]: body.capacities || {}}));
      setEvidenceReports(previous => {
        const next = {...previous};
        for (const [name, report] of Object.entries(body.reports || {})) {
          next[locationKey(name)] = report;
        }
        return next;
      });
      setDestinationResearchAt(previous => ({...previous, [active]: new Date().toLocaleString()}));
      const errors = body.errors;
      if (errors?.length) {
        setDestinationResearchError(previous => ({
          ...previous,
          [active]: `${errors.length} research step(s) incomplete. ${errors[0]}`
        }));
      }
    } catch (error) {
      if (!request.signal.aborted) {
        setDestinationResearchError(previous => ({
          ...previous, [active]: error instanceof Error ? error.message : "Research unavailable"
        }));
      }
    } finally {
      if (destinationRequests.current.get(active) === request) {
        destinationRequests.current.delete(active);
        setDestinationResearchByStay(previous => ({...previous, [active]: false}));
      }
    }
  }
  async function researchSelectedHotel(name:string,city:string,country:string,requestKey:string){
    if (!name || !validHotelResearchLocation(city, country) || requestsForHotelEvidence.current.has(requestKey)) return;
    requestsForHotelEvidence.current.add(requestKey);
    setEvidenceLoading(p=>({...p,[requestKey]:true}));
    setEvidenceErrors(p=>({...p,[requestKey]:""}));
    try{
      const res=await fetch("/api/admin/epoch-ai/hotel-research/evidence",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({hotelName:name,city,country,crmProfile:true})});
      const body=await readResearchJson<{report?:HotelEvidenceReport;structuredResearch?:StructuredHotelResearch;officialSiteCandidates?:HotelOfficialSiteCandidate[];supplierResearch?:HotelSupplierResearch;crmEntries?:HotelCrmEntry[];partial?:boolean;error?:string}>(res);
      if(!res.ok||!body.report)throw Error(body.error||"Research unavailable");
      setEvidenceReports(p=>({...p,[requestKey]:body.report!}));
      setCrmEntriesByHotel(previous => ({...previous, [requestKey]: body.crmEntries ?? []}));
      const supplierResearch = body.supplierResearch;
      if (supplierResearch) setSupplierResearchByKey(p=>({...p,[requestKey]:supplierResearch}));
      setPartialResearchByKey(p=>({...p,[requestKey]:Boolean(body.partial)}));
      setOfficialSitesByKey(p=>({
        ...p,
        [requestKey]:body.officialSiteCandidates||[]
      }));
      setStructuredResearchByKey(p=>({
        ...p,
        [requestKey]:body.structuredResearch||{
          contacts:[],
          capacities:[],
          capacityStatus:"unverified"
        }
      }));
    }catch(error){setEvidenceErrors(p=>({...p,[requestKey]:error instanceof Error?error.message:"Research unavailable"}));}
    finally {
      requestsForHotelEvidence.current.delete(requestKey);
      setEvidenceLoading(p=>({...p,[requestKey]:false}));
    }
  }
  async function saveApprovedLead(mode: "verified" | "pending-contact") {
    if (!stay || !selectedName || !contactLocationReady || crmSaving) return;

    const saveKey = evidenceKey;
    if (chosen && (!pendingCrmContact || crmMatchesForSelected.length !== 1 || crmMatchesForSelected[0]?.id !== chosen.id)) {
      setCrmSaveStatusByHotel(prev=>({...prev,[saveKey]:"Check possible duplicate suppliers in CRM before completing this lead."}));
      return;
    }
    const setStatus = (message: string) => setCrmSaveStatusByHotel(previous => ({...previous, [saveKey]: message}));
    const pending = mode === "pending-contact";
    const phone = researchForm.phone.trim();
    if (!gate?.stayReady || (!pending && gate.issues.length) || evidenceLoading[saveKey]) return;

    const facilities = facilitiesChecked ? facilitiesLink : undefined;
    const crmEntries = crmDraftEntries.filter(entry => includedEntries.includes(hotelCrmEntryKey(entry)));
    const location = `${selectedName} in ${contactCity}, ${contactCountry}`;
    const confirmation = pending
      ? `Save ${location} as an inactive CRM lead with contact pending?`
      : `${pendingCrmContact ? "Add the reviewed contact to" : "Register"} ${location}?\n\nEmail: ${leadEmail}\nPhone: ${phone}\nSource: ${contactLink}`;
    if (!window.confirm(confirmation)) return;

    const base = {mode, name:selectedName, city:contactCity, country:contactCountry,
      hotelStay:{checkIn:stay.checkIn, checkOut:stay.checkOut, rooms:stay.rooms}};
    const payload = pending
      ? {...base, confirmation:"REGISTER LEAD WITH CONTACT PENDING"}
      : {...base, email:leadEmail, phone, source:contactLink, facilitiesSource:facilities, crmEntries,
        adminVerification:{confirmation:"REGISTER VERIFIED RESEARCH LEAD", contactChecked:true, facilitiesChecked}};

    setCrmSaving(true);
    setStatus("");
    try {
      const response = await fetch("/api/admin/epoch-ai/hotel-research/register", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify(payload),
      });
      const result = await readResearchJson<{error?:string; supplierId?:string; alreadyExists?:boolean; contactCompleted?:boolean}>(response);
      if (!response.ok || !result.supplierId) throw new Error(result.error || "CRM registration did not complete.");
      const registeredSupplierId = result.supplierId;
      setSavedSupplierByHotel(previous => ({...previous, [saveKey]: registeredSupplierId}));
      if (result.contactCompleted) setStatus("Reviewed contact added to the existing CRM lead.");
      else if (result.alreadyExists) setStatus("Existing hotel found. No details were changed. Review the record and approve missing fields.");
      else setStatus(pending ? "Inactive lead saved. Contact verification is pending." : "Inactive candidate saved with the reviewed contact.");
      setCrmSearch(previous=>({...previous,[active]:""}));
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not register supplier.");
    } finally {
      setCrmSaving(false);
    }
  }
  const referenceStay = stay?.reference;
  const referenceMismatch=Boolean(referenceStay&&stay&&(stay.city!==referenceStay.city||stay.checkIn!==referenceStay.checkIn||stay.checkOut!==referenceStay.checkOut||stay.rooms!==referenceStay.rooms));
  const resultKey=(name:string)=>discoveryIdentity(name,stay?.city??"") || stableHotelIdentity(name);
  const hotelBriefs = new Map(
    Object.entries(briefsByStay[active] || {}).map(([name, brief]) => [resultKey(name), brief])
  );
  const hotelBrief = (name: string) => hotelBriefs.get(resultKey(name));
  const eligibleByGuestRating = (name: string) => meetsHotelGuestRatingMinimum(hotelBrief(name));
  const matches=useMemo(()=>stay?searchCrmHotels(hotels,stay.city,crmSearch[active]||""):[],[stay,hotels,crmSearch,active])
    .filter(hotel => eligibleByGuestRating(hotel.name));
  const chosen=hotels.find(h=>h.id===supplierId[active]);
  const plannedHotel = stay?.hotelName;
  const plannedMatches = stay && plannedHotel ? matchHotelCrmRecords(plannedHotel, stay.city, hotels) : [];
  const selectedLeadName=leadByStay[active] || "";
  const selectedName=chosen?.name||selectedLeadName;
  const savedEmail = chosen ? contactEmail(chosen) : "";
  const pendingCrmContact = Boolean(chosen?.contactPending && !savedEmail);
  const contactCity = chosen?.city?.trim() || stay?.city.trim() || "";
  const contactCountry = chosen?.country?.trim() || country;
  const contactLocationReady = validHotelResearchLocation(contactCity, contactCountry);

  useEffect(()=>{
    if(selectedLeadName&&!chosen){
      researchDetailsRef.current?.scrollIntoView({behavior:"smooth",block:"start"});
    }
  },[selectedLeadName,chosen,active]);
  const evidenceKey = chosen ? JSON.stringify([locationKey(selectedName), chosen.id, contactCity, contactCountry]) : locationKey(selectedName);
  const reviewingContact = Boolean(chosen && contactMode[active]);
  const showingInquiry = !reviewingContact || openedInquiry[active] === chosen?.id;
  useEffect(() => {
    if (!reviewingContact) return;
    const target = pendingCrmContact ? researchDetailsRef.current : document.getElementById("epoch-crm-review");
    if (pendingCrmContact && researchDetailsRef.current) researchDetailsRef.current.open=true;
    target?.scrollIntoView({behavior:"smooth",block:"start"});
  },[reviewingContact,evidenceKey,pendingCrmContact]);
  const registeredSupplierId = savedSupplierByHotel[evidenceKey];
  const registeredHotel = registeredSupplierId ? hotels.find(h=>h.id===registeredSupplierId) : undefined;
  const crmSaveState = crmSaveStatusByHotel[evidenceKey];
  const reviewKey = JSON.stringify([evidenceKey, stay?.checkIn, stay?.checkOut, stay?.rooms, stay?.massRoom, stay?.massDate]);
  const evidenceReport=evidenceReports[evidenceKey];
  const profiles = profilesByStay[active];
  const shortlistProfile = !chosen && profiles && Object.hasOwn(profiles,selectedName) ? profiles[selectedName] : undefined;
  const supplierResearch = combineResearch(supplierResearchByKey[evidenceKey], shortlistProfile);
  const crmMatchesForSelected = stay && selectedName ? searchCrmHotels(hotels, stay.city, "")
    .filter(h => propertyKey(h.name) === propertyKey(selectedName)) : [];
  const structuredResearch=structuredResearchByKey[evidenceKey];
  const officialSiteCandidates=officialSitesByKey[evidenceKey]||[];
  const lead = contactLead(chosen ?? {name:selectedName,city:contactCity,country:contactCountry});
  const published = publishedHotelVerification(selectedName, contactCity, contactCountry);
  const publishedProfile = published && published.email.toLowerCase() !== "groups@humahotel.me" ? published : undefined;
  const researched = hotelResearchForm(supplierResearch, publishedProfile, contactEdits[evidenceKey], facilitiesSource[evidenceKey], officialContacts[evidenceKey]);
  const researchForm = !lead || contactEdits[evidenceKey] || Boolean(researched.email && (!chosen || pendingCrmContact)) ? researched : hotelResearchForm(
    supplierResearch, publishedProfile, {
      email: researched.email || lead.email,
      source: researched.email ? researched.source : lead.sourceUrl,
      phone: researched.phone || lead.phone,
    }, facilitiesSource[evidenceKey], officialContacts[evidenceKey]);
  const {contactLink, contactReviewKey, facilitiesLink} = researchForm;
  const contactChecked = Boolean(contactReviewKey && reviewedContact[evidenceKey] === contactReviewKey);
  const facilitiesChecked = Boolean(facilitiesLink && reviewedFacilitiesSource[evidenceKey] === facilitiesLink);
  const suitability=selectedName?buildSuitabilityReview({roomsRequested:stay?.rooms||0,massRoomRequired:Boolean(stay?.massRoom),totalRooms:leadEvidence(selectedName)?.totalRooms,marked:checkStatus[reviewKey]||{},hasPublicFacilitiesSource:Boolean(facilitiesLink)}):null;
  const leadEmail = researchForm.email.trim();
  const gate = stay ? registrationIssues(stay, contactLocationReady, contactChecked, researchForm.phone) : undefined;
  const phoneSource = safePublicUrl(
    (officialContacts[evidenceKey]?.phones.includes(researchForm.phone) ? officialContacts[evidenceKey].sourceUrl : "") ||
    supplierResearch?.contacts.find(c => c.phone?.number === researchForm.phone)?.phone?.sourceUrl ||
    (supplierResearch?.phone?.number === researchForm.phone ? supplierResearch.phone.sourceUrl : "") ||
    (publishedProfile?.phone === researchForm.phone ? publishedProfile.source : "") ||
    (lead?.phone === researchForm.phone ? lead.sourceUrl : ""));
  const crmDraftEntries = (crmEntriesByHotel[evidenceKey] ?? []).filter(entry =>
    entry.kind !== "email" && entry.kind !== "phone" &&
    (entry.kind !== "contact" || entry.value.toLowerCase() !== leadEmail.toLowerCase()));
  const includedEntries = includedCrmEntries[evidenceKey] ?? [];
  const excludedEntries = crmDraftEntries.map(hotelCrmEntryKey).filter(key=>!includedEntries.includes(key));
  const coverage=stay?assessHotelCoverage(stay,hotels):null;
  const candidateReviews=stay?reviewHotelCandidates(stay,hotels).filter(item => eligibleByGuestRating(item.name)):[];
  const addedHotelKey = locationKey("");
  const manualHotels = addedHotels[addedHotelKey] ?? [];
  const recommendationOptions=[
    ...manualHotels.map(name => ({name, inCrm:matchHotelCrmRecords(name,stay?.city||"",hotels).length>0, discovery:false, manual:true})),
    ...candidateReviews.map(item=>({name:item.name,inCrm:item.inCrm,discovery:false,manual:false})),
    ...(foundByStay[active]||[]).filter(item=>eligibleByGuestRating(item.name)&&item.identityStatus!=="identity-review"&&!candidateReviews.some(c=>compareLeadToCrm(item.name,[c.name]))&&!matchHotelCrmRecords(item.name,stay?.city||"",hotels).length).map(item=>({name:item.name,inCrm:false,discovery:true,manual:false}))];
  const researchShortlist=rankHotelResearchCandidates(recommendationOptions.map(item=>({
    ...item,report:evidenceReports[locationKey(item.name)],
    reviewedContact: item.name===selectedName&&contactChecked,
    reviewedFacilities: item.name===selectedName&&facilitiesChecked
  })),5);
  const discovered=(foundByStay[active]||[]).filter((item,index,all)=>
    eligibleByGuestRating(item.name) &&
    !candidateReviews.some(candidate=>compareLeadToCrm(item.name,[candidate.name])) &&
    !matchHotelCrmRecords(item.name,stay?.city||"",hotels).length &&
    all.findIndex(other=>stableHotelIdentity(other.name)===stableHotelIdentity(item.name))===index);
  function selectResearchLead(name:string){
    setLeadByStay(p=>({...p,[active]:name}));
    setManualLead(p=>({...p,[active]:""}));
    setSupplierId(p=>({...p,[active]:""}));
    setCopyStatus("");
  }
  function updateContact(edits: Partial<HotelResearchContactFields>) {
    const changesAddress = edits.email !== undefined || edits.source !== undefined || edits.phone !== undefined;
    const pair = changesAddress ? {email: researchForm.email, source: researchForm.source, phone: researchForm.phone} : {};
    setContactEdits(previous => ({
      ...previous, [evidenceKey]: {...previous[evidenceKey], ...pair, ...edits}
    }));
    if (changesAddress) setReviewedContact(previous => ({...previous, [evidenceKey]: ""}));
  }
  function updateFacilitiesSource(value: string) {
    setFacilitiesSource(previous => ({...previous, [evidenceKey]: value}));
    setReviewedFacilitiesSource(previous => ({...previous, [evidenceKey]: ""}));
  }
  function researchSelectedContact(name: string, city = stay?.city.trim() || "", researchCountry = country) {
    const key = locationKey(name);
    if (name && !supplierResearchByKey[key]) {
      void researchSelectedHotel(name, city, researchCountry, key);
    }
  }

  function reviewHotelLead(name: string) {
    if (selectedLeadName !== name || chosen) selectResearchLead(name);
    else if (researchDetailsRef.current) {
      researchDetailsRef.current.open = true;
      researchDetailsRef.current.scrollIntoView({behavior:"smooth",block:"start"});
    }
    researchSelectedContact(name);
  }

  function addHotelToList() {
    const entered = (manualLead[active] ?? "").trim();
    if (!stay || !stableHotelIdentity(entered)) return;
    const [property, suffix] = entered.split(",").map(part => part.trim());
    const name = suffix && stableHotelIdentity(suffix) === stableHotelIdentity(stay.city)
      ? property : entered;
    if (!stableHotelIdentity(name)) return;

    const identity = stableHotelIdentity(name);
    const matchesForName = searchCrmHotels(hotels, stay.city, "").filter(h => propertyKey(h.name) === propertyKey(name));
    if (matchesForName.length > 1) {
      selectResearchLead(name);
      return;
    }
    const existing = matchesForName[0];
    const alreadyListed = recommendationOptions.find(option => stableHotelIdentity(option.name) === identity);
    const displayName = existing?.name ?? alreadyListed?.name ?? name;
    setAddedHotels(previous => {
      const names = previous[addedHotelKey] ?? [];
      return names.some(item => stableHotelIdentity(item) === identity)
        ? previous : {...previous, [addedHotelKey]: [...names, displayName]};
    });
    setManualLead(previous => ({...previous, [active]: ""}));
    if (existing) selectCrmHotel(existing,true);
    else reviewHotelLead(displayName);
  }

  function selectCrmHotel(hotel: HotelContact, review = false) {
    // Preserve a reviewed research draft only for the exact property the admin chose.
    if (review && !chosen && selectedLeadName && !registeredHotel?.contactPending &&
        hotel.name.trim().toLowerCase() === selectedLeadName.trim().toLowerCase() &&
        hotel.city?.trim().toLowerCase() === contactCity.toLowerCase() &&
        hotel.country?.trim().toLowerCase() === contactCountry.toLowerCase() &&
        crmMatchesForSelected.length === 1 && crmMatchesForSelected[0].id === hotel.id) {
      const next = JSON.stringify([locationKey(hotel.name),hotel.id,hotel.city.trim(),hotel.country.trim()]);
      const transfer = <T,>(values:Record<string,T>) => values[evidenceKey] && !values[next]
        ? {...values,[next]:values[evidenceKey]} : values;
      setSupplierResearchByKey(transfer);
      setCrmEntriesByHotel(transfer);
      setOfficialContacts(transfer);
      setContactEdits(transfer);
    }
    setContactMode(p=>({...p,[active]:review}));
    setOpenedInquiry(p=>({...p,[active]:review ? (p[active] === hotel.id ? hotel.id : "") : hotel.id}));
    setSupplierId(p=>({...p,[active]:hotel.id}));
    setLeadByStay(p=>({...p,[active]:""}));
    setManualLead(p=>({...p,[active]:""}));
    if (review) {
      const city = hotel.city?.trim() || stay?.city.trim() || "";
      const nation = hotel.country?.trim() || country;
      const key = JSON.stringify([locationKey(hotel.name),hotel.id,city,nation]);
      if (hotel.contactPending && !contactEmail(hotel) && !supplierResearchByKey[key]) {
        void researchSelectedHotel(hotel.name,city,nation,key);
      }
      if (chosen?.id === hotel.id && reviewingContact) document.getElementById("epoch-crm-review")?.scrollIntoView({behavior:"smooth",block:"start"});
      return;
    }
    setCopyStatus("");
    requestAnimationFrame(() => document.getElementById("epoch-hotel-inquiry")?.scrollIntoView({behavior:"smooth",block:"start"}));
  }

  function clearLocationResearch() {
    setChurchUnavailable(previous=>({...previous,[active]:""}));
    destinationRequests.current.get(active)?.abort();
    destinationRequests.current.delete(active);
    setDestinationResearchByStay(previous => ({...previous, [active]: false}));
    setDestinationResearchAt(previous => ({...previous, [active]: ""}));
    setDestinationResearchError(previous => ({...previous, [active]: ""}));
    setBriefsByStay(previous => ({...previous, [active]: {}}));
    setInventoryConflicts(previous => ({...previous,[active]:[]}));
    setCapacityByStay(previous => ({...previous, [active]: {}}));
    setProfilesByStay(previous => ({...previous, [active]: {}}));
    setFoundByStay(previous => ({...previous, [active]: []}));
    setSelectedForQuotes(previous => ({...previous, [active]: []}));
    selectResearchLead("");
  }

  function update<K extends keyof Stay>(field: K, value: Stay[K]) {
    if (field==="checkIn" || field==="checkOut" || field==="massDate") {
      setChurchUnavailable(previous=>({...previous,[active]:""}));
    }
    if (field === "city") {
      setResearchCountry(previous => ({...previous, [active]: countryForCity[String(value)] || hotelStayCountry(String(value)) || ""}));
      clearLocationResearch();
    }
    setStays(current => current.map(item => item.id === active ? {...item, [field]: value} : item));
    setCopyStatus("");
  }

  function addStay() {
    const item = createProcurementStay(nextStayId.current++);
    setStays(current => [...current, item]);
    setActive(item.id);
    setCopyStatus("");
  }

  function removeStay() {
    const position = stays.findIndex(item => item.id === active);
    const remaining = stays.filter(item => item.id !== active);
    clearLocationResearch();
    setStays(remaining);
    setActive(remaining[Math.min(position, remaining.length - 1)]?.id ?? -1);
  }
  const scheduleDraft = hotelProcurementScheduleStays.safeParse(stays.map(item => ({
    ...item, country: (researchCountry[item.id] ?? item.country ?? countryForCity[item.city] ?? hotelStayCountry(item.city)) || undefined,
  })));
  const isSavedSchedule = Boolean(schedule && scheduleDraft.success &&
    JSON.stringify(schedule.stays) === JSON.stringify(scheduleDraft.data));

  async function saveSchedule() {
    if (!scheduleDraft.success || savingSchedule) return;
    setSavingSchedule(true);
    setScheduleError("");
    try {
      const response = await fetch(`/api/admin/epoch-ai/hotel-procurement/${encodeURIComponent(tourId)}/schedule`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: schedule?.revision ?? null, stays: scheduleDraft.data }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the stay schedule.");
      setSchedule(result.schedule);
      router.refresh();
    } catch (error) {
      setScheduleError(error instanceof Error ? error.message : "Could not save the stay schedule.");
    } finally {
      setSavingSchedule(false);
    }
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2">
      {stays.map((item, position) => {
        const city = item.city.trim();
        const repeatedCity = city && stays.some(other =>
          other.id !== item.id && other.city.trim().toLowerCase() === city.toLowerCase()
        );
        const label = item.ferry?.label ?? (city ? (repeatedCity ? `${city} (stay ${position + 1})` : city) : `Stay ${position + 1}`);
        return <button key={item.id} type="button" aria-pressed={item.id === active}
          onClick={() => { setActive(item.id); setCopyStatus(""); }}
          className={`rounded-lg px-3 py-2 text-sm font-medium ${item.id === active ? "bg-[#001F3F] text-white" : "border border-slate-200 bg-white text-slate-700"}`}>
          {label}
        </button>;
      })}
    </div>
    <section aria-label="Stay schedule" className="space-y-2 rounded-xl border bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-[#001F3F]">Stay schedule</h2>
        {isSavedSchedule && <p role="status" className="text-green-800">Schedule saved for quotation preparation.</p>}
      </div>
      <StandardReview planner={false} itinerary={itinerary} version={JSON.stringify(stays)}
        hotelNights={stays.every(s=>nights(s)>0)?stays.reduce((n,s)=>n+(s.ferry?0:nights(s)),0):null}/>
      {stays.map((s,i)=>i>0&&s.checkIn&&stays[i-1].checkOut&&s.checkIn>stays[i-1].checkOut?
        <p key={s.id} className="text-amber-900">Check the gap before {s.city||s.ferry?.label}. Account for transit or missing nights.</p>:null)}
      {!isSavedSchedule && <button type="button" disabled={!scheduleDraft.success || isSavedSchedule || savingSchedule}
        onClick={() => void saveSchedule()} className={actionButtonClass("confirm")}>
        {savingSchedule ? "Saving…" : "Save stay schedule"}
      </button>}
      {schedule && !isSavedSchedule && <p className="text-amber-800">The quote will use the last saved schedule until you save these edits.</p>}
      {!scheduleDraft.success && <p className="text-amber-800">{scheduleDraft.error.issues[0]?.message}</p>}
      {scheduleError && <p role="alert" className="text-red-700">{scheduleError}</p>}
    </section>
    <p className="text-xs text-slate-600">CRM updates and inquiry drafts are separate. Sending requires explicit approval.</p>
    {ferry && activeStay ? <section className="space-y-2 rounded-xl border bg-white p-4" aria-label="Overnight ferry">
      <h2 className="text-lg font-bold text-[#001F3F]">{ferry.label}</h2>
      <p className="text-sm text-slate-600">Day {ferry.day} · Overnight cabins</p>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label className="font-medium">Sailing date
          <input type="date" className="mt-1 block w-full rounded-lg border p-2" value={activeStay.checkIn} onChange={event => update("checkIn", event.target.value)} />
        </label>
        <label className="font-medium">Arrival date
          <input type="date" className="mt-1 block w-full rounded-lg border p-2" value={activeStay.checkOut} onChange={event => update("checkOut", event.target.value)} />
        </label>
      </div>
    </section> : null}
    {stay && isSavedSchedule && <SupplierDocumentImport key={JSON.stringify([tourId,active,stay.city,stay.checkIn,stay.checkOut])}
      scope={{tourId,stay:[stay.city,stay.checkIn,stay.checkOut]}} />}
    {stay?<details key={active} open={!isSavedSchedule || referenceMismatch || pendingMassPlan} className="rounded-xl border bg-white p-4 space-y-3" aria-label="Hotel stay details">
      <summary className="cursor-pointer font-semibold text-[#001F3F]">{stay.city || "New stay"} · {stay.checkIn || "Arrival"} – {stay.checkOut || "Departure"} · {stay.rooms} rooms {stay.massRoom ? "· Ask hotel about Mass on " + (stay.massDate || stay.checkIn) : pendingMassPlan ? "· Review Mass venue" : ""} · Edit stay</summary>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">Hotel city<input className="mt-1 w-full rounded-lg border p-2" value={stay.city} onChange={e=>update("city",e.target.value)}/></label>
        <label className="block text-sm font-medium">Country<input className="mt-1 w-full rounded-lg border p-2" value={researchCountry[active] ?? country} onChange={e=>{
          const value = e.target.value;
          setResearchCountry(previous=>({...previous,[active]:value}));
          clearLocationResearch();
        }}/></label>
      </div>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm font-medium">Check-in<input className="mt-1 w-full rounded-lg border p-2" type="date" value={stay.checkIn} onChange={e=>update("checkIn",e.target.value)}/></label><label className="text-sm font-medium">Check-out<input className="mt-1 w-full rounded-lg border p-2" type="date" value={stay.checkOut} onChange={e=>update("checkOut",e.target.value)}/></label></div>
      {referenceStay?<section className={`rounded-lg border p-3 text-xs ${referenceMismatch?"border-amber-400 bg-amber-50 text-amber-950":"border-sky-200 bg-sky-50 text-sky-950"}`}>
        <strong>2027 Balkan reference schedule (not a confirmed hotel booking):</strong> {referenceStay.city} · check-in {referenceStay.checkIn} · check-out {referenceStay.checkOut} · {referenceStay.rooms} rooms.
        {referenceMismatch?<><p className="mt-1 font-semibold">The editable stay fields differ from the 2027 reference. Verify the intended tour schedule before saving any inquiry.</p><button type="button" className={actionButtonClass("attention") + " mt-2"} onClick={()=>{clearLocationResearch();setResearchCountry(previous=>({...previous,[active]:countryForCity[referenceStay.city]||""}));setStays(current=>current.map(item=>item.id===active?{...item,...referenceStay}:item))}}>Restore 2027 reference stay (no database write)</button></>:<p className="mt-1">Current editable stay fields match the reference. Check the year and dates before approving.</p>}
      </section>:null}
      {nights(stay)===1&&<p className="text-sm text-amber-900">Review the purpose of this single night and allow time for luggage.</p>}
      {nights(stay)===2&&<p className="text-sm text-blue-900">Consider one hotel dinner and one local dinner. Check any half-board overlap.</p>}
      <p className="text-sm text-slate-600">Calculated nights: {nights(stay)||"Review dates"}</p>
      <label className="block text-sm font-medium">Number of rooms<input type="number" min={1} max={250} className="mt-1 w-full rounded-lg border p-2" value={stay.rooms} onChange={e=>update("rooms",Number(e.target.value))}/></label>
      {plannedHotel && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Hotel listed in the itinerary: <strong>{plannedHotel}</strong></span>
        <button type="button" className={actionButtonClass("review")} onClick={() => {
          if (plannedMatches.length === 1) selectCrmHotel(plannedMatches[0]);
          else reviewHotelLead(plannedHotel);
        }}>{plannedMatches.length === 1 ? "Prepare inquiry for this hotel" : "Research this hotel"}</button>
      </div>}
      <button type="button" onClick={removeStay} className={actionButtonClass("danger")}>Remove stay</button>
    </details>:null}
    {stay ? <section aria-label="Select a church for Mass">
      <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
        <legend className="px-1 font-semibold">Private Mass with our own priest</legend>
        <p>Request a private Mass at a Catholic church first. If unavailable, check English Mass for concelebration or ask the hotel for a private room.</p>
        {pendingMassPlan && !conflict && <p role="status" className="text-amber-900">
          The plan mentions hotel Mass on {stay.massDate || stay.checkIn || "a date to be chosen"}. No room request will be added until you select the hotel alternative.
        </p>}
        <label className="block font-medium">Mass date
          <input type="date" className="mt-1 block rounded-lg border p-2" value={stay.massDate || stay.checkIn}
            min={stay.checkIn || undefined} max={stay.checkOut || undefined}
            onChange={event=>update("massDate",event.target.value || undefined)}/>
        </label>
        {stay.massDate && (stay.massDate<stay.checkIn || stay.massDate>stay.checkOut) &&
          <p role="alert" className="text-amber-900">Choose a date within this stay before requesting a room.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={actionButtonClass("review")} disabled={!validMassDate||!locationReady||calendarDay?.blocked||churchState?.busy}
            onClick={()=>void suggestChurch()}>{churchState?.busy?"Checking churches…":"Suggest a church for private Mass"}</button>
          <span className="text-xs text-slate-700">{stay.city} · {calendarDay?.day} {massDate}</span>
          <Link href="/admin/mass-arrangements" className="font-medium text-blue-800 underline">Review Mass arrangements</Link>
        </div>
        {!locationReady && <p>Enter the city and country in the stay details.</p>}
        {calendarDay?.special && <p role="status" className="font-semibold text-amber-900">{calendarDay.calendar.join(" · ")} {calendarDay.blocked?"Plan the liturgy separately.":"Check the special timetable with the parish."}</p>}
        {churchState?.error && <p role="alert" className="text-amber-900">{churchState.error}</p>}
        {churchResult && <div className="space-y-2" aria-live="polite">
          {churchResult.existing.length>0 ? <div className="rounded-lg border bg-amber-50 p-3">
            <strong>This tour already has Mass arrangements on this date. Review them before making another request.</strong>
            {churchResult.existing.map((r,i)=><p key={i}>{r.churchName} · {r.status} {r.massTime||""}</p>)}
          </div> : <>
            <h3 className="font-semibold">Churches to contact for private Mass · {massDate}</h3>
            {churchResult.choices.map((choice,index)=><article key={choice.name} className="rounded-lg border bg-sky-50 p-3">
              <h4 className="font-semibold text-slate-900">{index===0?"First choice":"Alternative"} · {choice.name}</h4>
              <p>{choice.timing} · {choice.basis}</p>
              {choice.reviewed && <p>Active Catholic venue in Church CRM</p>}
              {choice.source && <a href={choice.source} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-800 underline">Review source</a>}
            </article>)}
            {!churchResult.choices.length && <p>No suitable church found in this search. Check the diocese before deciding that a church is unavailable.</p>}
            {churchResult.incomplete && <p className="text-amber-900">Public search incomplete. Check the current parish calendar.</p>}
            {churchResult.choices.length>0 && <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold text-blue-800">Preview private Mass request</summary>
              <p className="mt-2">Would it be possible for our accompanying priest to celebrate a private Mass for our pilgrimage group on {massDate} at {churchResult.choices[0].name}? Please advise available times, chapel capacity, access, required priest documents and any customary donation.</p>
            </details>}
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold text-blue-800">If private Mass is unavailable · English Mass and concelebration ({churchResult.english.length})</summary>
              {churchResult.english.map(choice=><div className="mt-2" key={choice.name}>
                <strong>{choice.name}</strong> · {choice.timing} · {choice.basis}{" "}
                {choice.source && <a href={choice.source} target="_blank" rel="noopener noreferrer" className="text-blue-800 underline">Review timetable</a>}
              </div>)}
              {!churchResult.english.length && <p>No English Mass timetable verified for this day. Check directly with the diocese.</p>}
              <p className="mt-2">Please confirm the English Mass time on {massDate}. May our group attend and may our accompanying priest concelebrate? Please advise any documents required.</p>
            </details>
            <p className="text-xs text-slate-700">For review only. The parish must confirm the group, time and permission for our priest. No request has been sent.</p>
          </>}
        </div>}
        <label className="block font-medium">Mass venue
          <select className="mt-1 block w-full rounded-lg border bg-white p-2"
            value={stay.massRoom?"hotel":pendingMassPlan?"review":"church"}
            onChange={event=>chooseMassVenue(event.target.value==="hotel")}>
            {pendingMassPlan && !conflict && <option value="review" disabled>Review church booking · Hotel request off</option>}
            <option value="church">Church booked or pending · No hotel request</option>
            <option value="hotel" disabled={conflict || churchState?.busy || !validMassDate || !stay.city.trim() || !stay.checkIn || !stay.checkOut || stay.checkIn>=stay.checkOut ||
              Boolean(stay.massDate && (stay.massDate<stay.checkIn || stay.massDate>stay.checkOut))}>
              Private church Mass unavailable · Request a hotel room for Mass
            </option>
          </select>
        </label>
        {stay.massRoom && <p role="status" className="text-blue-900">
          New hotel drafts ask about a private room on {stay.massDate || stay.checkIn}, available time, duration and cost.
          Confirm the room with the hotel and check priest and church authority approvals. Recheck the venue after changing dates or reopening the page.
        </p>}
      </fieldset>
    </section> : null}
    {stay?<section className="rounded-xl border border-blue-200 bg-white p-4 space-y-3" aria-label="Quick hotel quotation preparation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-[#001F3F]">Supplier CRM · {stay.city}</h2>
        <button type="button" className={actionButtonClass("review")} onClick={()=>{
          const panel = document.querySelector<HTMLDetailsElement>("#epoch-find-hotel");
          if (panel) { panel.open=true; panel.scrollIntoView({behavior:"smooth",block:"start"}); }
        }}>Find or add a hotel</button>
      </div>
      {coverage && <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={actionButtonClass("review")} disabled={destinationResearchLoading || !locationReady}
          onClick={()=>{
            const panel=document.querySelector<HTMLDetailsElement>("#epoch-find-hotel");
            if(panel){ panel.open=true; panel.scrollIntoView({behavior:"smooth",block:"start"}); }
            void researchDestinationHotels();
          }}>{destinationResearchLoading ? "Researching hotels…" : "Find hotels with Epoch AI"}</button>
        <span>{coverage.crmCount} in CRM · {coverage.contactableCrmCount} with an inquiry email</span>
        {!locationReady && <span className="text-amber-900">Open Edit stay and enter the city and country to search.</span>}
      </div>}
      <label className="block text-sm font-medium">Find a hotel already in Supplier CRM
        <input type="search" placeholder="Search hotel name or city" className="mt-1 w-full rounded border bg-white p-2" value={crmSearch[active]||""} onChange={e=>setCrmSearch(p=>({...p,[active]:e.target.value}))}/>
      </label>
      <div className="space-y-2">{matches.slice(0,12).map(hotel=>{
        const selected=(selectedForQuotes[active]||[]).some(item=>item.supplierId===hotel.id);
        const recipient=contactEmail(hotel);
        const phone=hotelPhone(hotel);
        const otherEmails=additionalContacts(hotel,recipient);
        const possibleDuplicate=hotels.some(h=>h.id!==hotel.id && propertyKey(h.name)===propertyKey(hotel.name) && propertyKey(h.city||"")===propertyKey(hotel.city||""));
        const incomplete=!hotel.email?.trim() || !hotel.phone?.trim();
        return <div key={hotel.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
          <div className="min-w-0 space-y-1 break-words text-sm">
            <Link className="font-semibold text-blue-800 underline" target="_blank" rel="noopener noreferrer" href={`/admin/suppliers/${encodeURIComponent(hotel.id)}`}>{hotel.name}</Link> · {hotel.city || stay.city}
            <p>Email · {recipient || <span className="text-amber-800">No inquiry recipient</span>}</p>
            {otherEmails.length>0 && <p className="text-xs">Other CRM contacts · {otherEmails.join(", ")}</p>}
            <p>Phone · {phone || <span className="text-amber-800">Missing</span>}{!hotel.phone && phone ? " (contact)" : ""}</p>
            {possibleDuplicate && <p className="font-medium text-amber-900">Possible duplicate · compare the CRM records before saving</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={()=>selectCrmHotel(hotel,true)} className={actionButtonClass(incomplete?"attention":"secondary")}>{incomplete?"Complete CRM":"Review CRM"}</button>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={selected} onChange={e=>compareDraft({name:hotel.name, supplierId:hotel.id},e.target.checked)}/> Compare drafts</label>
            <button type="button" onClick={()=>selectCrmHotel(hotel)} className={actionButtonClass("review")}>{chosen?.id===hotel.id && showingInquiry?"Selected — edit below":"Prepare inquiry"}</button></div>
        </div>;
      })}</div>
      {!matches.length?<p className="text-sm text-amber-900">No matching CRM hotel. Choose Find hotels with Epoch AI to research this destination.</p>:null}
      {matches.length>12?<p className="text-xs text-slate-600">Showing first 12 matches. Search to narrow the list.</p>:null}
      {!!selectedForQuotes[active]?.length && <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={!(selectedForQuotes[active]||[]).length} onClick={()=>setShowQuoteDrafts(value=>!value)} className={actionButtonClass("review")}>{showQuoteDrafts?"Hide":"Preview"} selected drafts ({(selectedForQuotes[active]||[]).length})</button><p className="text-xs text-slate-600">Preview only. Save and approve each inquiry separately after checking its recipient.</p></div>}
      {showQuoteDrafts&&(selectedForQuotes[active]||[]).length?<div className="space-y-2">{(selectedForQuotes[active]||[]).map(choice=>{
        const {name}=choice;
        const candidate=draftHotel(choice,hotels);
        const example=inquiry(stay,name);
        return <details key={JSON.stringify(choice)} className="rounded border p-3"><summary className="cursor-pointer text-sm font-semibold">{name} {candidate?.city ? "· "+candidate.city : ""} — {candidate?contactEmail(candidate)||"Email missing":choice.supplierId ? "Review CRM match" : "Research lead · choose the CRM record to assign a recipient"}</summary><p className="mt-2 text-xs text-amber-900">Unsaved preview, not approved and not sent. Confirm the supplier identity and recipient before saving.</p><p className="mt-2 text-sm font-medium">{example.subject}</p><pre className="mt-2 whitespace-pre-wrap break-words text-xs">{example.body}</pre></details>})}</div>:null}
    </section>:null}
    {stay?<div className="grid gap-5">
    {chosen && !pendingCrmContact && crmSaveState && <p role="status" className="break-words text-sm">{crmSaveState} {chosen.email} · {chosen.phone}</p>}
    {chosen && !pendingCrmContact && reviewingContact && <HotelContactReview key={evidenceKey}
      hotel={chosen} entries={crmEntriesByHotel[evidenceKey] ?? []}
      onInquiry={()=>selectCrmHotel(chosen)}
      email={{value:researchForm.email,sourceUrl:researchForm.source}}
      phone={lead && researchForm.phone === lead.phone ? {value:lead.phone,sourceUrl:lead.sourceUrl} : {value:researchForm.phone,sourceUrl:
        (officialContacts[evidenceKey]?.phones.includes(researchForm.phone) ? officialContacts[evidenceKey].sourceUrl : "") ||
        supplierResearch?.contacts.find(c=>c.phone?.number===researchForm.phone)?.phone?.sourceUrl ||
        (supplierResearch?.phone?.number===researchForm.phone ? supplierResearch.phone.sourceUrl : "") ||
        (publishedProfile?.phone===researchForm.phone ? publishedProfile.source : "")}}
      loading={Boolean(evidenceLoading[evidenceKey])} disabled={!contactLocationReady}
      error={evidenceErrors[evidenceKey]} partial={Boolean(partialResearchByKey[evidenceKey])}
      onResearch={()=>void researchSelectedHotel(selectedName,contactCity,contactCountry,evidenceKey)} />}
    {selectedName && showingInquiry && <div className="space-y-4 rounded-xl border bg-white p-5">
      <h2 id="epoch-hotel-inquiry" className="text-lg font-bold text-[#001F3F]">Review &amp; save quotation request</h2>
      <p className="text-sm text-slate-700">Hotel to approach: <strong>{selectedName || "Not selected"}</strong>. Contact email: <strong>{chosen?contactEmail(chosen)||"Not in CRM":leadEmail||"Not found"}</strong>{!chosen && leadEmail && !contactChecked ? " (review required)" : ""}.</p>
      {(!chosen || pendingCrmContact) && selectedName ? <ResearchHotelManualInquiry key={JSON.stringify([evidenceKey,stay.checkIn,stay.checkOut,stay.rooms,stay.massRoom,stay.massDate])} hotelName={selectedName} stay={stay} recipient={leadEmail} contactVerified={contactChecked} /> : null}

      {chosen&&!contactEmail(chosen)?<p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Recipient not verified — check the hotel&apos;s current official contact source before proceeding.</p>:null}
      {chosen&&!pendingCrmContact?<HotelInquiryWorkspace key={`${active}:${chosen.id}:${stay.city}:${stay.checkIn}:${stay.checkOut}:${stay.rooms}:${stay.massRoom}:${stay.massDate ?? ""}`} tourId={tourId} hotel={chosen} stay={stay}/>:null}
    </div>}<div className="space-y-4 rounded-xl border bg-white p-5" aria-label="Optional hotel research">
      {coverage?<details id="epoch-find-hotel" className="rounded-xl border border-slate-200 bg-slate-50/50 p-3"><summary className="cursor-pointer font-semibold text-[#001F3F]">Find or add a hotel</summary><section className="mt-3 space-y-4 text-sm" aria-label="Hotel research and supplier selection">
        <button type="button" disabled={destinationResearchLoading||!locationReady} onClick={()=>void researchDestinationHotels()} className={actionButtonClass("review")}>{destinationResearchLoading?"Researching...":"Find more hotel options"}</button>
        {!locationReady?<p className="text-xs text-slate-600">Enter a destination and country to search for hotels.</p>:null}
        <div className="space-y-1">
          <h3 className="text-base font-bold text-[#001F3F]">Hotel Research &amp; Supplier Selection</h3>
          <p className="text-xs text-slate-600">{stay.city} · {stay.checkIn||"Check-in not set"} to {stay.checkOut||"Check-out not set"} · {stay.rooms} rooms requested</p>
        </div>
        <details className="text-xs text-slate-600"><summary className="cursor-pointer">Supplier research coverage</summary><p className="mt-2">CRM: {coverage.crmCount} · Known leads: {candidateReviews.filter(item=>!item.inCrm).length} · Published contact profiles: {candidateReviews.filter(item=>item.contactEvidence).length}</p></details>
        <section className="rounded-lg border border-slate-200 bg-white p-3 space-y-3" aria-label="Epoch AI hotel recommendations">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h4 className="font-semibold text-[#001F3F]">Epoch AI — Hotel Recommendations</h4>
              <p className="text-xs text-slate-600">Review published evidence, then confirm group availability and terms directly with the hotel.</p></div>
            {destinationResearchLoading?<span className="text-xs text-slate-500" role="status">Researching hotels...</span>:null}
          </div>
          <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();addHotelToList();}}>
            <label className="min-w-48 flex-1 text-xs font-medium">Hotel name
              <input
                value={manualLead[active] ?? ""}
                maxLength={180}
                onChange={event=>{
                  const value = event.target.value;
                  setManualLead(previous=>({...previous,[active]:value}));
                }}
                placeholder="Enter a hotel you know"
                className="mt-1 w-full rounded border p-2"
              />
            </label>
            <button type="submit" disabled={!manualLead[active]?.trim()} className={actionButtonClass("review")}>
              Check CRM & review hotel
            </button>
          </form>
          {(() => {
            const grouped=new Map<string,typeof recommendationOptions[number]>();
            for(const option of recommendationOptions){
              const key=resultKey(option.name);
              const prior=grouped.get(key);
              // Never allow a web title to replace an existing CRM property.
              if(!prior || (option.inCrm&&!prior.inCrm) ||
                 (option.inCrm===prior.inCrm && prior.manual && !option.manual)) grouped.set(key,option);
            }
            const choices=[...grouped.values()].map(option=>{
              const brief = hotelBrief(option.name);
              const report=evidenceReports[locationKey(option.name)];
              const officialDomains=["marriott.com","hilton.com","all.accor.com","accor.com","ihg.com","hyatt.com","radissonhotels.com","scandichotels.com","hotel-sirius.com","swissdiamondhotel.com"];
              const sources=[...(brief?.sourceUrls||[]),...(foundByStay[active]||[]).filter(result=>resultKey(result.name)===resultKey(option.name)).map(result=>result.sourceUrl)];
              const verifiedSite = reviewedHotel(option.name,stay.city,country)?.url;
              const knownSite = publishedHotelVerification(option.name,stay.city,country)?.source;
              const officialUrl=verifiedSite ?? (knownSite && !isDetailPage(knownSite) ? knownSite : undefined) ??
                sources.find(url=>{try{if(isDetailPage(url))return false;const host=new URL(url).hostname.toLowerCase();return officialDomains.some(domain=>host===domain||host.endsWith("."+domain));}catch{return false;}});
              const hotelQuery=`${option.name} ${stay.city} ${country}`;
              const websiteSearch=`https://www.google.com/search?q=${encodeURIComponent(hotelQuery+" official hotel website")}`;
              const reviewSearch=`https://www.google.com/search?q=${encodeURIComponent(hotelQuery+" hotel guest reviews ratings")}`;
              const rateSearch=`https://www.google.com/travel/hotels?q=${encodeURIComponent(hotelQuery+" "+stay.checkIn+" "+stay.checkOut)}`;
              const published = Object.entries(capacityByStay[active] || {}).find(([name])=>resultKey(name)===resultKey(option.name))?.[1];
              const curated = leadEvidence(option.name);
              const conflict = (inventoryConflicts[active] ?? []).some(name=>resultKey(name)===resultKey(option.name));
              const capacity = conflict ? undefined : published || (curated && {totalRooms:curated.totalRooms,sourceUrl:curated.source});
              const records = option.inCrm ? propertyMatches(option.name,stay.city,country,hotels) : [];
              const choice = records.length===1 ? {name:records[0].name, supplierId:records[0].id} : {name:option.name};
              return {...option,choice,conflict,capacity,brief,officialUrl,websiteSearch,reviewSearch,rateSearch,bullets:brief?.reasons?.length?brief.reasons:summarizeHotelEvidence(option.name,report)};
            });
            const {top,extra,leads,qualifies:screened}=rankShortlist(choices,stay.rooms);
            const selected=selectedForQuotes[active]||[];
            const card=(option:typeof choices[number],index:number)=><div key={resultKey(option.name)} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1"><p className="font-semibold text-[#001F3F]">{index+1}. {option.name} <span className="ml-1 text-[10px] font-medium text-slate-500">{option.inCrm?"In CRM":option.manual?"Manually added":option.discovery?"New discovery":"Known lead"}</span></p>
                    <p className="mt-1 text-xs text-slate-700">{option.capacity ? <><strong>{option.capacity.totalRooms} published guest rooms and suites</strong> · <a href={option.capacity.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Capacity source</a></> : option.conflict ? "Conflicting published room counts · check hotel inventory" : "Published room count unavailable"}</p>
                    <p className={screened(option) ? "text-xs font-medium text-green-800" : "text-xs font-medium text-amber-900"}>
                      {screened(option) ? "Published score and inventory meet criteria" :
                        option.capacity && option.capacity.totalRooms < Math.max(80,stay.rooms) ? "Below preferred room count" :
                        !meetsHotelGuestRatingMinimum(option.brief) ? "Below minimum rating" : "Research lead · evidence incomplete"}
                    </p>
                    {!option.brief?.rating && <p className="text-xs text-slate-700">Guest rating unverified</p>}
                    {option.brief?.rating?<p className="text-xs text-slate-700">Guest rating: {option.brief.rating} {option.brief.ratingSourceUrl?<a href={option.brief.ratingSourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Source</a>:null}</p>:null}
                    {option.brief?.bbRate?<p className="text-xs text-slate-700">Indicative BB rate: {option.brief.bbRate}</p>:null}
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <a href={option.officialUrl||option.websiteSearch} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">{option.officialUrl?"Hotel website":"Find official website"}</a>
                      <a href={option.rateSearch} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">Check rates</a>
                      <a href={option.reviewSearch} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">Read reviews</a>
                    </div>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700">{option.bullets.slice(0,5).map((reason,i)=><li key={`${i}:${reason}`}>{reason}</li>)}</ul>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {!option.inCrm?<button type="button" onClick={()=>reviewHotelLead(option.name)} className={actionButtonClass("review")}>Verify contact &amp; register</button>:<button type="button" onClick={()=>{const records=matchHotelCrmRecords(option.name,stay.city,hotels);if(records.length===1)selectCrmHotel(records[0],true);else selectResearchLead(option.name);}} className={actionButtonClass("review")}>Review CRM</button>}
                    <label className="flex items-center gap-1 text-xs font-semibold"><input type="checkbox" checked={selected.some(item=>option.choice.supplierId ? item.supplierId===option.choice.supplierId : !item.supplierId && item.name===option.name)}
                      onChange={e=>compareDraft(option.choice,e.target.checked)}/> Compare drafts</label>
                  </div>
                </div>
              </div>;
            return <div className="space-y-3">
              <p className="text-sm text-slate-700">{choices.length} hotels · {top.length+extra.length} meet both criteria · Guest score of at least 4/5 and {Math.max(80,stay.rooms)}+ rooms</p>
              {top.length>0 && <div>
                <h5 className="font-semibold text-[#001F3F]">Shortlist · {top.length} of 4</h5>
                <p className="text-xs text-slate-600">Highest guest scores first. For equal scores, CRM hotels come first, followed by larger properties.</p>
              </div>}
              {destinationResearchAt[active] && top.length < 4 && <p role="status" className="text-sm text-amber-900">
                {4-top.length} more {top.length===3?"hotel is":"hotels are"} needed to complete the shortlist. Review remaining leads for missing evidence.
              </p>}
              <p className="text-xs text-slate-600">Ask each hotel to confirm availability for {stay.rooms} rooms on these dates.</p>
              {top.map(card)}
              {extra.length>0 && <details key={active+"-extra"} className="space-y-3 rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold text-blue-800">More qualifying hotels ({extra.length})</summary>
                {extra.map((item,i)=>card(item,top.length+i))}
              </details>}
              {leads.length>0 && <details key={active+"-leads"} className="space-y-3 rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold text-blue-800">Research leads ({leads.length}) · Review evidence</summary>
                {leads.map((item,i)=>card(item,top.length+extra.length+i))}
              </details>}
              {!choices.length&&!destinationResearchLoading?<p className="text-xs text-slate-700">No hotels identified from available sources.</p>:null}
              <p className="text-xs text-slate-600">Select hotels here to include them in the quick preview above. Inquiries remain separate for approval and audit.</p>
            </div>;
          })()}
          {destinationResearchAt[active]?<p className="text-xs text-slate-500">Last destination research: {destinationResearchAt[active]} (this browser session)</p>:null}
          {destinationResearchError[active]?<p role="alert" className="text-xs text-amber-900">{destinationResearchError[active]}</p>:null}
          <p className="text-xs text-slate-600">Choose hotels to request quotations. Drafts only — no emails are sent.</p>
        </section>
        <details className="rounded-lg border border-slate-200 bg-white p-3 text-xs"><summary className="cursor-pointer font-semibold text-[#001F3F]">View discovery source pages and raw research leads</summary>
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-[#001F3F]">Discover additional hotels</p><span className="text-xs text-slate-500">No Google Cloud needed</span></div>
          <p className="text-xs text-slate-600">Searches public websites for additional hotel names. Existing CRM hotels and known leads are excluded from suggested names. No Google Cloud account required. Automatic results need a server-side Brave Search API key; otherwise use manual links.</p>

          {discovered.length?<div className="space-y-2"><p className="text-xs font-semibold text-[#001F3F]">Possible new hotels — not yet verified ({discovered.length})</p>
            {discovered.map(result=><div key={`${result.name}:${result.sourceUrl}`} className="rounded border p-2 text-xs"><p className="font-semibold">{result.name}</p>
              <p className="text-slate-500">{result.sourceType==="possible-official-site"?"Possible hotel website":"Third-party mention"} · {result.sourceHost}</p>
              <p className={result.identityStatus==="identity-review"?"text-amber-900 font-semibold":"text-slate-600"}>{result.identityStatus==="identity-review"?"Identity mismatch — do not register from this result":"Source/name consistency screen only — not verified"}</p>
              <p className="text-slate-600">{result.identityNote}</p>
              <p className="text-slate-600">{result.snippet||"No source excerpt"}</p>
              <div className="mt-1 flex flex-wrap gap-2"><a href={result.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Inspect source</a>
                <button type="button" disabled={result.identityStatus==="identity-review"} onClick={()=>reviewHotelLead(result.name)} className={actionButtonClass("review")}>{result.identityStatus==="identity-review"?"Identity review required":"Review candidate"}</button></div>
              <p className="mt-1 text-amber-800">Verify hotel identity, address and official website before using this name; group capacity and contact remain unknown.</p></div>)}</div>:null}
        </div>
        </details>
        <details className="rounded-lg border border-slate-200 bg-white p-3 text-xs"><summary className="cursor-pointer font-semibold text-[#001F3F]">View complete hotel candidate directory ({candidateReviews.length} known)</summary>
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold text-[#001F3F]">Hotel candidates</h4><span className="text-xs text-slate-600">{candidateReviews.length} known candidates · {discovered.length} possible new names</span></div>
          <p className="text-xs text-slate-600">Research candidates are not approved suppliers. Confirm room availability and group terms with each hotel.</p>
          <div className="space-y-2">{candidateReviews.map(item=>{
            const crmHotel=hotels.find(h=>item.crmIds.includes(h.id));
            const activeItem=selectedName.toLocaleLowerCase()===item.name.toLocaleLowerCase();
            return <div key={item.name} className={`rounded-lg border p-3 ${activeItem?"border-blue-400 bg-blue-50":"border-slate-200 bg-white"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 flex-1"><p className="font-semibold text-[#001F3F]">{item.name}</p><p className="mt-1 text-xs text-slate-600">{item.inCrm?"Supplier CRM":"Research lead"} · {item.contactEvidence?"Contact source on file":"Contact needs verification"} · {item.capacityStatus==="unknown"?"Capacity unknown":item.capacityStatus==="capacity-caution"?"Capacity caution":"Size screen only"}</p>{activeItem?<p className="mt-1 text-xs text-blue-800">Next: {item.questions[0]}</p>:null}</div>
                <div className="flex flex-wrap gap-2"><a href={hotelResearchSearchUrl(stay.city,item.name)} target="_blank" rel="noopener noreferrer" className="rounded border px-2 py-1 text-xs text-blue-700">Research</a><button type="button" onClick={()=>{if(crmHotel)selectCrmHotel(crmHotel,true);else reviewHotelLead(item.name);}} className={actionButtonClass("review")}>{activeItem?"Selected":item.inCrm?"Select CRM":"Review lead"}</button></div>
              </div>
            </div>;
          })}</div>
          {!candidateReviews.length?<p className="rounded-lg border bg-white p-3 text-xs">No known hotel candidates for this destination. Research hotels and enter independently verified details below.</p>:null}
        </div>
        </details>
        <details className="rounded-lg border bg-white p-3 text-xs"><summary className="cursor-pointer font-semibold text-[#001F3F]">Find another hotel in Supplier CRM</summary>
          <div className="mt-3 space-y-2"><label className="block font-medium">Search by hotel name, city or country<input type="search" className="mt-1 w-full rounded border p-2" value={crmSearch[active]||""} onChange={e=>setCrmSearch(p=>({...p,[active]:e.target.value}))}/></label>
          <select className="w-full rounded border p-2" value={supplierId[active]||""} onChange={e=>{const hotel=hotels.find(item=>item.id===e.target.value);if(hotel)selectCrmHotel(hotel,true);else setSupplierId(p=>({...p,[active]:""}));}}><option value="">Choose a CRM hotel (optional)</option>{chosen&&!matches.some(h=>h.id===chosen.id)?<option value={chosen.id}>{chosen.name} (selected)</option>:null}{matches.map(h=><option key={h.id} value={h.id}>{h.name} — {h.city||"City not recorded"}</option>)}</select>
          <Link href="/admin/suppliers?type=HOTEL" className="inline-block text-blue-700 underline">Open all hotel suppliers in CRM</Link></div>
        </details>
        <p className="text-xs text-slate-600">Review → verify evidence → explicitly approve CRM registration → prepare inquiry draft. Nothing on this screen approves a booking, price or supplier email.</p>
      </section></details>:null}
        {selectedName ? <details ref={researchDetailsRef} key={evidenceKey} open={!chosen || pendingCrmContact} className="scroll-mt-8 space-y-2 rounded-lg border border-blue-300 bg-white p-3"><summary className="cursor-pointer text-sm font-semibold text-[#001F3F]">{chosen?"View research details":"Verify contact & register"} — {selectedName} {chosen?"(CRM)":"(research lead)"}</summary><div className="mt-3 space-y-3">
          {chosen && !pendingCrmContact ? <section className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm" aria-label="Supplier CRM status">
            <h3 className="font-semibold text-[#001F3F]">Already in Supplier CRM</h3>
            <button type="button" className={actionButtonClass("review")} onClick={()=>selectCrmHotel(chosen,true)}>Review missing CRM details</button>
          </section> : !chosen && (registeredHotel || crmMatchesForSelected.length) ? <section className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm" aria-label="Supplier CRM matches">
            <h3 className="font-semibold text-[#001F3F]">Matching hotel in Supplier CRM</h3>
            {crmSaveState ? <p role="status">{crmSaveState}</p> : null}
            {registeredHotel && <p className="break-words">Saved in CRM · {registeredHotel.email || "Email missing"} · {registeredHotel.phone || "Phone missing"}</p>}
            <p>{crmMatchesForSelected.length > 1 ? "Possible duplicates. Open each record and verify the property before choosing." : "Select the existing supplier record for this stay."}</p>
            {(registeredHotel ? [registeredHotel] : crmMatchesForSelected).map(hotel => <div key={hotel.id} className="flex flex-wrap items-center gap-2">
              <Link target="_blank" rel="noopener noreferrer" href={`/admin/suppliers/${encodeURIComponent(hotel.id)}`} className="text-blue-800 underline">Open supplier record</Link>
              <button type="button" className={actionButtonClass("review")} onClick={()=>selectCrmHotel(hotel,true)}>
              {hotel.contactPending && !contactEmail(hotel) ? "Review pending contact" : "Review CRM details"} — {hotel.name}{contactEmail(hotel) ? ` · ${contactEmail(hotel)}` : ""}
            </button></div>)}
          </section> : <section className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm" id="epoch-crm-review" aria-label="Review and approve hotel for Supplier CRM">
            <h3 className="font-semibold text-[#001F3F]">{pendingCrmContact ? "Complete contact verification" : "Review and approve hotel for Supplier CRM"}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block font-medium">Hotel recipient email
                <input type="email" value={researchForm.email} onChange={e=>updateContact({email:e.target.value})} className="mt-1 w-full rounded border bg-white p-2"/>
              </label>
              <label className="block font-medium">Published phone
                <input type="tel" value={researchForm.phone} onChange={e=>updateContact({phone:e.target.value})} className="mt-1 w-full rounded border bg-white p-2"/>
              </label>
            </div>
            <label className="block font-medium">Contact source HTTPS URL
              <input type="url" value={researchForm.source} onChange={e=>updateContact({source:e.target.value})} className="mt-1 w-full rounded border bg-white p-2"/>
            </label>
            {phoneSource && phoneSource !== contactLink && <a className="block text-blue-700 underline" href={phoneSource} target="_blank" rel="noopener noreferrer">Review published phone source</a>}
            {contactLink ? <a href={contactLink} target="_blank" rel="noopener noreferrer" className="inline-block text-blue-700 underline">Open contact source for review</a> : null}
            <label className="flex items-start gap-2">
              <input className="mt-1" type="checkbox" checked={contactChecked} disabled={!contactReviewKey}
                onChange={e=>{
                  if (e.target.checked) {
                    setContactEdits(previous => ({...previous, [evidenceKey]: {
                      ...previous[evidenceKey], email: researchForm.email, source: researchForm.source, phone: researchForm.phone,
                    }}));
                  }
                  setReviewedContact(previous => ({...previous, [evidenceKey]: e.target.checked ? contactReviewKey : ""}));
                }}/>
              I checked that this published source lists the hotel&apos;s recipient email.
            </label>
            {!contactReviewKey ? <p role="status" className="text-xs text-amber-900">
              {evidenceLoading[evidenceKey] ? "Epoch AI is searching for published contact details…"
                : evidenceErrors[evidenceKey] || (evidenceReport
                  ? "Epoch AI did not find a clear match for a published email and its source. Review the research results or enter a source you found."
                  : contactLocationReady ? "Enter a published email and its source, or run contact research." : "Enter the city and country in Stay details to search.")}
            </p> : null}
            {contactReviewKey && !researchForm.phone.trim() ? <p className="text-xs text-amber-900">Add the hotel’s published phone to complete verified registration.</p> : null}
            {!contactReviewKey && !evidenceLoading[evidenceKey] ? <button type="button" disabled={!contactLocationReady}
              onClick={()=>void researchSelectedHotel(selectedName, contactCity, contactCountry, evidenceKey)}
              className={actionButtonClass("review")}>
              Search again for contact details
            </button> : null}
            <section className="space-y-2 rounded border bg-white p-2">
              <h4 className="font-medium">Facilities evidence (optional)</h4>
              <label className="block">Facilities source HTTPS URL
                <input type="url" className="mt-1 w-full rounded border p-2" value={researchForm.facilities} onChange={e=>updateFacilitiesSource(e.target.value)}/>
              </label>
              {facilitiesLink ? <>
                <a href={facilitiesLink} target="_blank" rel="noopener noreferrer" className="inline-block text-blue-700 underline">Open facilities source for review</a>
                <label className="flex items-start gap-2">
                  <input className="mt-1" type="checkbox" checked={facilitiesChecked}
                    onChange={e=>setReviewedFacilitiesSource(previous => ({...previous, [evidenceKey]: e.target.checked ? facilitiesLink : ""}))}/>
                  I reviewed this facilities source and want to include it.
                </label>
              </> : null}
              <p className="text-xs text-slate-600">You can register the contact and leave facilities for hotel follow-up.</p>
            </section>
            {crmDraftEntries.length ? <div className="space-y-2">
              <p className="font-medium">Additional CRM details found by Epoch AI</p>
              <p className="text-xs">Select only the details you have checked. Extra contacts are optional.</p>
              <HotelCrmDraftEntries entries={crmDraftEntries} excluded={excludedEntries} onToggle={key =>
                setIncludedCrmEntries(previous => {
                  const saved = previous[evidenceKey] ?? [];
                  return {...previous, [evidenceKey]: saved.includes(key) ? saved.filter(item => item !== key) : [...saved, key]};
                })} />
            </div> : null}
            <div className="flex flex-wrap items-center gap-3">
              {chosen && !showingInquiry ? <button type="button" className={actionButtonClass("review")} onClick={()=>selectCrmHotel(chosen)}>Prepare inquiry</button> : <a href="#epoch-hotel-inquiry" className="text-blue-700 underline">Review inquiry draft</a>}
              {(!registeredSupplierId || pendingCrmContact) && gate ? <>
                <p role="status" id="hotel-approval-help" className="w-full text-sm text-slate-800">
                  {evidenceLoading[evidenceKey] ? "Checking contact and facilities evidence…" :
                    gate.issues.join(" ") || "Ready for review. Registration keeps the supplier inactive."}
                </p>
                <button type="button" aria-describedby="hotel-approval-help" disabled={crmSaving || Boolean(evidenceLoading[evidenceKey]) || gate.issues.length>0} onClick={()=>void saveApprovedLead("verified")}
                  className={actionButtonClass("confirm")}>
                  {crmSaving ? "Saving…" : pendingCrmContact ? "Approve & save verified contact" : "Approve & register in Supplier CRM"}
                </button>
              </> : null}
              {!chosen && !registeredSupplierId && (!contactChecked || !researchForm.phone.trim()) ? (
                <button type="button" disabled={crmSaving || Boolean(evidenceLoading[evidenceKey]) || !gate?.stayReady} onClick={()=>void saveApprovedLead("pending-contact")}
                  className={actionButtonClass("attention")}>
                  {crmSaving ? "Saving…" : "Save inactive lead · contact pending"}
                </button>
              ) : null}
              {registeredSupplierId || chosen ? (
                <Link href={`/admin/suppliers/${registeredSupplierId || chosen?.id}`} className="text-blue-700 underline">Open supplier record</Link>
              ) : null}
            </div>
            {crmSaveState ? <p role="status">{crmSaveState}</p> : null}
          </section>}
          <details className="space-y-3"><summary className="cursor-pointer font-semibold">Additional research and hotel sources</summary>
          <OfficialHotelPageResearch key={evidenceKey} hotelName={selectedName}
            onContactRetrieved={extraction => setOfficialContacts(previous => ({...previous, [evidenceKey]: extraction}))} />
          {(() => { const profile=publishedProfile; return profile ? <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-slate-800 space-y-2">
            <p className="font-bold text-[#001F3F]">Published hotel information ({profile.reviewedOn ?? "18 Nov 2026"})</p>
            <p><strong>Published contact:</strong> {profile.email} ({profile.contactType})</p>
            <p><strong>Phone:</strong> {profile.phone}</p>
            <p><strong>Publicly advertised:</strong> {profile.publishedFacts.join("; ")}</p>
            <p className="text-amber-900"><strong>Confirm with hotel:</strong> {profile.openQuestions.filter(question=>stay.massRoom || !/\bMass\b/i.test(question)).join("; ")}</p>
            <div className="flex flex-wrap items-center gap-2"><a href={profile.source} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Contact evidence</a><a href={profile.facilitiesSource} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Facilities evidence</a>
              {(!chosen || pendingCrmContact) ? <button type="button" onClick={()=>updateContact({email:profile.email,source:profile.source,phone:profile.phone})} className={actionButtonClass("review")}>Use published contact in draft</button> : null}</div>
            <p className="text-slate-600">This research snapshot is not live monitoring, and the published address may be a general inbox. Check recipient and terms before approval. No message is sent or CRM record created.</p>
          </div>:null; })()}
          <section className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs space-y-2" aria-label="Automated hotel evidence research">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-[#001F3F]">Automated public research</p>
              <button type="button" disabled={Boolean(evidenceLoading[evidenceKey])||!contactLocationReady} onClick={()=>void researchSelectedHotel(selectedName,contactCity,contactCountry,evidenceKey)} className={actionButtonClass("review")}>{evidenceLoading[evidenceKey]?"Researching...":"Research hotel contact and facilities"}</button></div>
            <p className="text-slate-600">Searches public pages and groups source-linked indications. This does not automatically verify claims, update CRM, or confirm supplier terms.</p>
            {evidenceErrors[evidenceKey]?<p role="alert" className="text-amber-900">{evidenceErrors[evidenceKey]}</p>:null}
            {partialResearchByKey[evidenceKey] ? <p role="status">Some research sources were unavailable. You can retry the search.</p> : null}
            {supplierResearch ? <HotelSupplierResearchCard
              research={supplierResearch}
              massRoom={stay.massRoom}
              onUseContact={contact => updateContact({
                email:contact.email, source:contact.sourceUrl,
                phone:contact.phone?.number ?? ""
              })}
              onUseFacilities={(!chosen || pendingCrmContact) ? updateFacilitiesSource : undefined}
            /> : null}
            {evidenceReport?<details className="space-y-2 rounded border p-2">
              <summary className="cursor-pointer font-semibold">Additional research sources</summary>
              <section className="rounded-lg border border-sky-200 bg-white p-3 space-y-2"
                aria-label="Possible official hotel websites">
                <p className="font-semibold text-[#001F3F]">
                  Possible official hotel websites
                </p>
                <p className="text-slate-600">
                  These websites are research candidates only.
                  Their identity and ownership have not been verified.
                  No webpage has been retrieved automatically.
                </p>
                {officialSiteCandidates.length ? (
                  <div className="space-y-2">
                    {officialSiteCandidates.map(item=>(
                      <div key={item.sourceUrl}
                        className="rounded border border-slate-200 p-2">
                        <p className="font-medium break-all">
                          {item.hostname}
                        </p>
                        <p className="text-slate-600">{item.reason}</p>
                        <a href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 underline break-all">
                          Review possible official website
                        </a>
                        <p className="text-amber-800">
                          Identity review required. Retrieval not authorized.
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-amber-800">
                    No matching official-site candidate identified.
                    Continue manual verification.
                  </p>
                )}
              </section>

              <div className="rounded-lg border border-blue-200 bg-white p-3 space-y-3">
                <p className="font-semibold text-[#001F3F]">
                  Research findings — contact and room capacity
                </p>
                <p className="text-slate-600">
                  These are search-result indications, not verified hotel
                  contacts or confirmed room inventory. Inspect the original
                  source before using any information.
                </p>
                <div className="space-y-2">
                  <p className="font-semibold">Possible contact emails</p>
                  {structuredResearch?.contacts.length ? (
                    structuredResearch.contacts.map((item,index)=>(
                      <div key={`${item.email}:${item.sourceUrl}:${index}`}
                        className="rounded border p-2 space-y-1">
                        <p className="break-all font-medium">{item.email}</p>
                        <a href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 underline">
                          Inspect published source
                        </a>
                        <div>
                          <button type="button"
                            className={actionButtonClass("review")}
                            onClick={()=>updateContact({email:item.email,source:item.sourceUrl})}>
                            Use candidate in manual draft
                          </button>
                        </div>
                        <p className="text-amber-900">
                          Admin verification required before copying.
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="text-amber-800">
                      No contact email extracted. Check the official
                      hotel contact page manually.
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="font-semibold">Published room-count indications</p>
                  {structuredResearch?.capacities.length ? (
                    structuredResearch.capacities.map((item,index)=>(
                      <div key={`${item.totalRooms}:${item.sourceUrl}:${index}`}
                        className="rounded border p-2">
                        <p>
                          <strong>{item.totalRooms} rooms</strong>
                          {" — "}
                          {item.suitability==="preferred"
                            ? "Preferred size indication (120+)"
                            : item.suitability==="possible"
                            ? "Possible size indication (80-119)"
                            : item.suitability==="caution"
                            ? "Capacity caution (50-79)"
                            : "Below preferred minimum (under 50)"}
                        </p>
                        <a href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-700 underline">
                          Inspect room-count source
                        </a>
                      </div>
                    ))
                  ) : (
                    <p className="text-amber-800">
                      No room count extracted. Hotel capacity remains unknown.
                    </p>
                  )}
                  <p className="text-slate-600">
                    Room counts are unverified. A published hotel inventory
                    does not establish availability of {stay.rooms} rooms for our dates.
                  </p>
                </div>
              </div>
              <p className="font-semibold text-[#001F3F]">Concise public research · {new Date(evidenceReport.searchedAt).toLocaleString()}</p>
              <p className="text-slate-700">Recommendation: <strong>{researchShortlist.find(item=>item.name===selectedName)?.status==="recommend-inactive-crm"?"Consider INACTIVE CRM registration with Admin approval":chosen?"Already in CRM — review existing supplier":"Investigate further before CRM registration"}</strong>. Search excerpts are indications, not independently verified facts.</p>
              {evidenceReport.findings.length?<details className="rounded border bg-white p-2"><summary className="cursor-pointer font-semibold">View original research sources ({evidenceReport.findings.length} indications)</summary><div className="mt-2 space-y-2">{hotelEvidenceSummary(evidenceReport).map(group=><div key={group.topic} className="rounded border bg-white p-2"><p className="font-semibold capitalize">{group.topic} — {group.findings.length} cited source(s)</p>{group.findings.map((finding,i)=><div key={`${finding.sourceUrl}:${i}`} className="mt-1 text-xs"><p>{finding.excerpt?`Published excerpt (unverified): ${finding.excerpt}`:finding.statement}</p><a href={finding.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">Inspect: {finding.sourceTitle}</a></div>)}</div>)}</div></details>:<p className="text-amber-900">No property-matched evidence found. Do not infer suitability.</p>}
              <p className="text-xs text-slate-600">Outstanding supplier confirmations are listed in Group suitability below. They are not established by public search results.</p>
              <p className="text-amber-900">{evidenceReport.note}</p>
            </details>:null}
          </section>
          {suitability?<section className="rounded-lg border border-slate-200 bg-white p-3 text-xs space-y-2" aria-label="Hotel suitability assessment">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-[#001F3F]">Group suitability — evidence gaps</p><span className="font-medium text-amber-900">{suitability.openCount} of {suitability.totalCount} checks still open</span></div>
            <p className="text-slate-600">This is a follow-up checklist, not a hotel score, ranking, approval or verified capacity estimate. Marked checklist items remain self-reported until their supporting sources are reviewed.</p>
            <div className="space-y-1">{suitability.items.map(item=><p key={item.id} className="flex gap-2"><span className={item.marked?"text-sky-700 font-medium":"text-amber-800 font-medium"}>{item.marked?"Marked":"Open"}</span><span>{item.label}{item.note?` — ${item.note}`:""}</span></p>)}</div>
            <p className="font-semibold text-[#001F3F]">Priority follow-up questions</p>
            <ol className="list-decimal pl-5 space-y-1">{suitability.questions.map(q=><li key={q}>{q}</li>)}</ol>
            <p className="text-amber-900">Confirm the room block, rates and accessible rooms directly with the hotel.{stay.massRoom ? " Confirm permission, timing and cost for the private Mass room too." : ""}</p>
          </section>:null}
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700"><strong>Preliminary capacity screen:</strong> {screenGroupCapacity(stay.rooms,leadEvidence(selectedName)?.totalRooms).message} {leadEvidence(selectedName)?.totalRooms ? `(${stay.rooms} rooms requested / ${leadEvidence(selectedName)?.totalRooms} published rooms)` : ""} <span className="block mt-1">Confirm the {stay.rooms}-room allotment with the hotel.</span></div>
          </details>
          <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border p-3 text-xs space-y-2">
            <p className="font-semibold text-[#001F3F]">Public evidence review</p>
            <p className="text-slate-600">Only check items supported by a reviewed public source. These checks do not establish hotel availability.</p>
            {publicEvidenceChecklist.map(item=><label key={item} className="flex items-start gap-2"><input type="checkbox" checked={Boolean(checkStatus[reviewKey]?.[item])} onChange={e=>setCheckStatus(prev=>({...prev,[reviewKey]:{...(prev[reviewKey]||{}),[item]:e.target.checked}}))}/>{item}</label>)}
          </div>
          <div className="rounded-lg border p-3 text-xs space-y-2">
            <p className="font-semibold text-[#001F3F]">Requires direct hotel confirmation</p>
            <p className="text-slate-600">Mark confirmed only after receiving attributable hotel evidence. Ask the hotel to confirm the requested {stay.rooms} rooms for these dates.</p>
            {hotelConfirmationChecklist.filter(item=>!item.includes("Mass room")||stay.massRoom).map(item=><label key={item} className="flex items-start gap-2"><input type="checkbox" checked={Boolean(checkStatus[reviewKey]?.[item])} onChange={e=>setCheckStatus(prev=>({...prev,[reviewKey]:{...(prev[reviewKey]||{}),[item]:e.target.checked}}))}/>{item}</label>)}
          </div>
          </div>
          <p className="text-xs text-slate-600">Unapproved research selections and diligence checks stay in this browser session only. No message is sent. Supplier confirmations require actual offer evidence.</p>
        </div></details>:null}

    </div></div>:!ferry ? <p className="text-sm text-slate-600">No hotel stays found. Add a stay to begin.</p> : null}
    {stay && <details className="rounded-xl border bg-white p-4"><summary className="cursor-pointer font-semibold">Record a hotel offer</summary>
      <RecordManualHotelOffer key={active} tourId={tourId} stay={stay} hotels={hotels} />
    </details>}
    <button type="button" onClick={addStay} className={actionButtonClass("review")}>+ Add hotel stay</button>
  </div>;
}
