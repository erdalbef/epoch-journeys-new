import {it, expect} from "vitest";
import {hotelMassPlan, itineraryProcurementStays} from "./hotelStayCities";
import {reviewStandard} from "./standardReview";
import {prepareItineraryHotelStays} from "../quotes/epochQuotePreparation";

const program = [
  "Arrive Sarajevo\nDinner and overnight in Sarajevo.",
  "Sarajevo - Kotor Bay (Montenegro)\nCelebrate a private Mass at the hotel, subject to approval. Dinner and overnight in the Kotor Bay area.",
  "Kotor - Perast\nCelebrate Sunday Mass at the Cathedral of St. Tryphon. Return to the hotel for dinner and overnight.",
  "Kotor Bay - Shkoder - Tirana\nCelebrate Mass at the basilica. Continue to Tirana for dinner and overnight.",
  "Tirana\nDinner and overnight in Tirana.",
  "Tirana - Ohrid\nAfter hotel check-in and time to rest, celebrate Mass at the Catholic Church of Saints Cyril and Methodius and St. Benedict. Dinner and overnight in Ohrid.",
  "Ohrid\nDinner and overnight in Ohrid.",
  "Letnica - Pristina\nCelebrate Mass at the shrine. Continue to Pristina for dinner and overnight.",
  "Skopje\nDinner and overnight in Skopje.",
  "Skopje\nDinner and overnight in Skopje.",
  "Nis - Belgrade\nDinner and overnight in Belgrade.",
  "Belgrade\nGather for a farewell dinner and overnight in Belgrade.",
  "Departure\nAirport transfer."
].map((s,i)=>`Day ${i+1}, May ${7+i}, 2027: ${s}`).join("\n");
const stays = itineraryProcurementStays(program,[]);
const audit = reviewStandard({itinerary:program,duration:13,hotelNights:12});
it("reconciles seven stays across twelve consecutive nights",()=>{
  expect(stays.map(s=>[s.city,s.nightCount])).toEqual([
    ["Sarajevo",1],["Kotor Bay",2],["Tirana",2],["Ohrid",2],["Pristina",1],["Skopje",2],["Belgrade",2]]);
  expect(stays[0].checkIn).toBe("2027-05-07");
  expect(stays.at(-1)?.checkOut).toBe("2027-05-19");
  for(let i=1;i<stays.length;i++)expect(stays[i].checkIn).toBe(stays[i-1].checkOut);
  expect(audit.nights).toBe(12);
  expect(audit.findings.some(f=>f.action.includes("Reconcile missing overnight"))).toBe(false);
});
it("recognizes the private Mass in Kotor and the church Mass in Ohrid",()=>{
  expect(stays.filter(s=>s.massRoom).map(s=>[s.city,s.massDate])).toEqual([["Kotor Bay","2027-05-08"]]);
  expect(audit.findings.filter(f=>f.action.includes("private room")).map(f=>f.where)).toEqual(["Day 2 · 2027-05-08"]);
  expect(audit.findings.some(f=>f.where.startsWith("Day 6 ·")&&f.action.includes("Catholic affiliation"))).toBe(true);
});
it("checks the quotation fallback without relying on a saved schedule",()=>{
  const quote=prepareItineraryHotelStays({id:"sample",title:"Example",itinerary:program,overviewItinerary:null},"2027-05-07","2027-05-19");
  expect(quote.hotels.map(h=>h.nights)).toEqual([1,2,2,2,1,2,2]);
});
it.each(["Mass at the hotel","Private Mass in our hotel meeting room","Mass: Hotel meeting room","At the hotel, celebrate Mass.","Private meeting room for Mass","Mass in a private meeting room"])("recognizes %s",s=>expect(hotelMassPlan(s)).toBe(true));
it.each(["Mass at a parish and return to the hotel","After hotel check-in celebrate Mass at the cathedral","No Mass at the hotel","Optional Mass at the hotel","Mass at the church or at the hotel","Hotel breakfast before Mass","Mass at the parish. Transfer to the hotel."])("avoids false room requests for %s",s=>expect(hotelMassPlan(s)).toBe(false));
it.each(["Overnight flight to Rome.","Continue to Rome or Milan for dinner and overnight.","Dinner and overnight.","Return to the hotel for dinner and overnight.","Continue to the hotel for dinner and overnight.","If possible, continue to Rome for dinner and overnight."])("leaves uncertain locations unresolved for %s",s=>{
  expect(itineraryProcurementStays("Day 1 Arrival\n"+s,[])).toHaveLength(0);
});
it("keeps an explicit overnight label authoritative",()=>{
  expect(itineraryProcurementStays("Day 1 Arrival\nContinue to Rome for dinner and overnight.\nOvernight: Assisi",[])[0].city).toBe("Assisi");
});
it("does not extend a stay across a skipped day or a ferry",()=>{
  const text="Day 1\nOvernight: Rome\nDay 3\nReturn to the hotel for dinner and overnight.\nDay 4\nOvernight ferry to Split.\nDay 5\nReturn to the hotel for dinner and overnight.";
  const result=itineraryProcurementStays(text,[]);
  expect(result).toHaveLength(2);
  expect(result[0].nightCount).toBe(1);
  expect(result[1].ferry?.day).toBe(4);
});
