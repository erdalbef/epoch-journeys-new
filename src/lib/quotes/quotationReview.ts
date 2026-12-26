import { operationalCategoryLabels, type OperationalCostCategory } from "./operationalSupplierRates";
import { quotePreparationDateRange, type QuotePreparationStay } from "./epochQuotePreparation";

// Read-only checks on the working form. Never calculate rates or change a saved quotation here.
export const stages = ["group","prepare","hotels","services","offer","review"] as const;
export type Stage = typeof stages[number];
export type Issue = {stage:Stage; message:string};
type Hotel = {
  hotelName:string; destination:string; stayType:string; nights:number;
  singlePerPerson:number; doubleTwinPerPerson:number;
  stayCheckIn?:string; stayCheckOut?:string;
  supplierRateRequiresReconfirmation?:boolean; supplierRateValidity?:string;
  supplierCityTaxNeedsReview?:boolean; supplierOfferWarnings?:string[];
};
type Service = {label:string; category:string; quantity:number; unitCost:number};
type Operation = {
  label:string; category:string; scope:string; costMode:string; totalContractCost:number;
  dailyRate:number; numberOfDays:number; hotelNights:number; hotelPerNight:number;
  accommodationCoveredElsewhere?:boolean; mealDays:number; mealsPerDay:number;
};
type ReviewInput = {
  paying:number; start:string; end:string; selectedTour:boolean; hasAgent:boolean;
  hotels:Hotel[]; services:Service[]; operations:Operation[]; compMismatch:boolean;
  missingRooms:string[]; mealErrors:string[]; outdated:boolean;
  plan:{hotels:QuotePreparationStay[]; ferries:unknown[];operations:OperationalCostCategory[];visits:number}|null;
  reconciles:boolean; belowCost:boolean; hasPrice:boolean;
};
const positive=(n:number)=>Number.isFinite(n)&&n>0;
const place=(s:string)=>s.trim().toLowerCase().normalize("NFC");

export function quotationReview(input:ReviewInput) {
  const issues:Issue[]=[];
  function flag(stage:Stage,message:string){issues.push({stage,message});}
  if(!input.selectedTour)flag("group","Select a tour for itinerary and supplier research.");
  if(!input.hasAgent)flag("group","Review the agency or enter a recipient for a direct quotation.");
  if(!Number.isInteger(input.paying)||input.paying<1)flag("group","Enter the number of paying pilgrims.");
  if(!quotePreparationDateRange(input.start,input.end))flag("group","Check the requested start and end dates.");
  if(input.compMismatch)flag("group","Named complimentary places exceed the group allowance.");
  if(input.outdated)flag("prepare","The tour, dates or group changed. Recheck the itinerary and supplier rates.");

  const core=input.hotels.filter(h=>h.stayType==="CORE");
  if(!core.length && !input.plan?.hotels.length)flag("hotels","Check whether accommodation is required.");
  if(input.plan){
    // Each hotel row can cover only one planned stay, including repeat visits to the same city.
    const available=core.slice();
    for(const stay of input.plan.hotels){
      const i=available.findIndex(h=>place(h.destination)===place(stay.city)&&h.nights===stay.nights&&
        (!h.stayCheckIn||h.stayCheckIn===stay.checkIn)&&(!h.stayCheckOut||h.stayCheckOut===stay.checkOut));
      if(i<0)flag("hotels",[stay.city,stay.checkIn,"Check the planned stay and number of nights."].filter(Boolean).join(" · "));
      else available.splice(i,1);
    }
    if(input.plan.visits>0&&!input.services.some(r=>r.category==="ENTRANCE"&&(r.label.trim()||r.unitCost>0)))
      flag("services","Check admission costs for the visits listed in the itinerary.");
    for(const category of new Set(input.plan.operations)){
      if(category!=="FERRY"&&!input.operations.some(r=>r.scope==="CORE"&&r.category===category))
        flag("services",operationalCategoryLabels[category]+" · Check coverage for the itinerary.");
    }
    if(input.plan.ferries.length>input.operations.filter(r=>r.scope==="CORE"&&r.category==="FERRY").length)
      flag("services","Check the cost of each itinerary ferry crossing.");
  }
  core.forEach((h,i)=>{
    const name=[h.destination,h.hotelName].filter(Boolean).join(" · ")||"Hotel "+(i+1);
    const missing=[!positive(h.nights)&&"nights",!positive(h.singlePerPerson)&&"Single",!positive(h.doubleTwinPerPerson)&&"Double/Twin"].filter(Boolean);
    if(missing.length)flag("hotels",name+" · Missing "+missing.join(", ")+".");
    if(h.supplierRateRequiresReconfirmation||h.supplierRateValidity==="EXPIRED_ESTIMATE")
      flag("hotels",name+" · Reconfirm the supplier rate.");
    if(h.supplierCityTaxNeedsReview)flag("hotels",name+" · Verify the city tax.");
    if(h.supplierOfferWarnings?.length)flag("hotels",name+" · Review the supplier offer warnings.");
  });
  for(const room of input.missingRooms)flag("hotels","Complimentary accommodation · "+room);
  for(const error of input.mealErrors)flag("services",error);
  input.services.forEach((row,i)=>{
    if(!row.label.trim()&&row.category==="ENTRANCE"&&row.quantity===1&&row.unitCost===0)return;
    if(!positive(row.unitCost)||!positive(row.quantity))
      flag("services",(row.label.trim()||"Service "+(i+1))+" · Check the per-person rate and quantity.");
  });
  input.operations.forEach((row,i)=>{
    if(row.scope!=="CORE")return;
    const label=row.label.trim()||"Operation "+(i+1);
    const priced=row.costMode==="DAILY"?positive(row.dailyRate)&&positive(row.numberOfDays):positive(row.totalContractCost);
    if(!priced)flag("services",label+" · Confirm the cost or check if it is included elsewhere.");
    if(!row.accommodationCoveredElsewhere&&row.hotelNights>0&&!positive(row.hotelPerNight))
      flag("services",label+" · Staff accommodation rate missing.");
    if(row.mealDays>0&&!positive(row.mealsPerDay))flag("services",label+" · Staff meal cost missing.");
  });
  if(!input.hasPrice)flag("offer","Review the Single and Double/Twin NET prices.");
  if(!input.reconciles)flag("review","Check the difference between the itemized costs and the group total.");
  if(input.belowCost)flag("review","The Double/Twin selling price is below cost.");
  return issues;
}
