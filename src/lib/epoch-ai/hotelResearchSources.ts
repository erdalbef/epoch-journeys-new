import {propertyTitle,safePublicUrl, type WebHotelResult} from "./hotelWebResearch";

// Published leads checked 26 December 2026. No date-specific availability,
// rates, guest scores or approval are implied. Restrict to this destination.
const stockholm = [
  {name:"Clarion Hotel Sign", url:"https://www.strawberryhotels.com/hotels/sweden/stockholm/clarion-hotel-sign/",rooms:558},
  {name:"Scandic Grand Central", url:"https://www.scandichotels.com/en/hotels/scandic-grand-central",rooms:391},
  {name:"Scandic Continental", url:"https://www.scandichotels.com/en/hotels/scandic-continental"},
  {name:"Grand Hôtel", url:"https://grandhotel.se/en",rooms:279,
    inventoryUrl:"https://www.mynewsdesk.com/grand_hotel/news/general-press-information-grand-hotel-stockholm-496418"},
];
export function reviewedHotels(city:string, country:string) {
  return /^stockholm$/i.test(city.trim()) && /^(sweden|sverige)$/i.test(country.trim()) ? stockholm : [];
}
export function discoveryIdentity(name:string,city:string) {
  const clean=(v:string)=>v.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const key=clean(propertyTitle(name,city));
  const suffix=" "+clean(city);
  return (key.endsWith(suffix) ? key.slice(0,-suffix.length) : key).replaceAll(" ","");
}
export function reviewedHotel(name:string,city:string,country:string) {
  return reviewedHotels(city,country).find(item=>discoveryIdentity(name,city)===discoveryIdentity(item.name,city));
}

export function isDetailPage(url:string) {
  const valid=safePublicUrl(url);
  if(!valid)return true;
  const path=new URL(valid).pathname;
  return /(?:^|\/)(?:contact(?:-us|s|-details|-information)?|kontakt|kontakta-oss|directions|about(?:-us)?|maps?|gallery|reservations?|book(?:ing)?|offers?|dining|restaurants?|spa|events?|meetings?|facilities|amenities|rooms(?:-suites)?)(?:[/.]|$)|\.(?:pdf|docx?)$/i.test(path);
}

export function chooseHotelHomepage(pages:WebHotelResult[]) {
  return pages.filter(page=>!isDetailPage(page.url))
    .sort((a,b)=>new URL(a.url).pathname.split("/").length-new URL(b.url).pathname.split("/").length)[0]?.url;
}
