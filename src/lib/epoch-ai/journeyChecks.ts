import { loadDirectory, usAdvice, type Advisory } from "./usTravelAdvisory";
import { boundedBody, clean, contains, link, publicPlace, rows } from "./destinationResearch";

type Lead = { title:string; excerpt:string; url:string };
type Window = { dates:string[]; local:string[]; observances:string[] };
export type JourneyCheck = Window & {
  place:string; checked:string; status:"hold"|"incomplete"|"review";
  advisory:Advisory|null; disruptions:Lead[]; events:Lead[]; reasons:string[];
};
const iso=(n:number)=>new Date(n).toISOString().slice(0,10);
const dayMs=86400000;
export function validStart(s:string){
  return /^20\d\d-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && iso(Date.parse(s))===s;
}
// Gregorian computus. These are planning reminders, never local service times.
function easter(y:number){
  const a=y%19, b=Math.floor(y/100), c=y%100;
  const h=(19*a+b-Math.floor(b/4)-Math.floor((b-Math.floor((b+8)/25)+1)/3)+15)%30;
  const l=(32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7;
  const n=h+l-7*Math.floor((a+11*h+22*l)/451)+114;
  return Date.UTC(y,Math.floor(n/31)-1,n%31+1);
}
const fixed:Record<string,string>={
  "01-01":"Mary, Mother of God and New Year’s Day","06-29":"Saints Peter and Paul",
  "08-15":"Assumption","11-01":"All Saints","11-02":"All Souls",
  "12-08":"Immaculate Conception","12-24":"Christmas Eve","12-25":"Christmas","12-31":"New Year’s Eve"
};
const movable:Record<number,string>={
  [-46]:"Ash Wednesday",[-7]:"Palm Sunday",[-3]:"Holy Thursday",[-2]:"Good Friday — no celebration of Mass",
  [-1]:"Holy Saturday — check Easter Vigil arrangements",0:"Easter Sunday",1:"Easter Monday",49:"Pentecost"
};
export function travelWindow(start:string|undefined,days:number,overnight=false):Window{
  if(!Number.isInteger(days)||days<4||days>30)throw Error("DURATION");
  if(start===undefined)return {dates:[],local:[],observances:[]};
  if(!validStart(start))throw Error("DATE");
  const dates=Array.from({length:days},(_,i)=>iso(Date.parse(start)+i*dayMs));
  const local=dates.slice(overnight?1:0);
  return visitWindow(local,dates);
}
export function visitWindow(local:string[],dates=local):Window{
  if(local.some(d=>!validStart(d)))throw Error("DATE");
  const observances=local.flatMap(date=>{
    const d=new Date(date), delta=(+d-easter(d.getUTCFullYear()))/dayMs;
    const items=[fixed[date.slice(5)],movable[delta]||(delta>-7&&delta<0?"Holy Week":d.getUTCDay()===0?"Sunday":"")].filter(Boolean);
    return items.length?[date+" · "+items.join(" / ")]:[];
  });
  return {dates,local,observances};
}

const warning=/\b(?:do not travel|do not go|reconsider travel|avoid (?:all |any )?(?:non[- ]?essential )?travel|advises? against|level [34]|armed conflict|civil unrest|violent (?:protests?|clashes)|warfare|missiles?|airstrikes?|rocket attacks?|state of emergency|curfews?|evacuat\w*|border closures?|closed borders?)\b/i;
const disruption=/\b(?:protests?|demonstrations?|riots?|unrest|strikes?|lockdowns?|blockades?|violence|clashes|closures?|attacks?|bombings?|fighting|disruptions?|conflict|terrorism)\b/i;
const event=/\b(?:celebrations?|processions?|feasts?|pilgrimages?|festivals?|holidays?|jubilee|marathons?|crowds?|closures?|closed|concerts?|conventions?|exhibitions?|Easter|Christmas|Holy Week|Ramadan|Passover|Eid|Masses)\b/i;
function extract(page:unknown,where:string[]){
  const found:Lead[]=[];
  for(const raw of rows(page)){
    if(!raw||typeof raw!=="object")continue;
    const r=raw as Record<string,unknown>,u=link(r.url);
    if(!u||found.some(s=>s.url===u.href))continue;
    const title=clean(r.title,160),excerpt=clean(r.description,420),s=title+" "+excerpt;
    if(!title||!excerpt||!where.some(p=>contains(s,p))||
      /(?:ignore|disregard|override|assistant|system prompt|password|secret|api key|https?:|@|www\.|book now)/i.test(s))continue;
    found.push({title,excerpt,url:u.href});
  }
  return found;
}
const asText=(l:Lead)=>l.title+" "+l.excerpt;
const monthName=(d:string)=>new Date(d).toLocaleString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
export function assess(place:string,w:Window,advisory:Advisory|null,pages:unknown[]):JourneyCheck{
  const names=place.split(", ");

  const recent=extract(pages[0],[names[0]]);
  const disruptions=recent.filter(x=>warning.test(asText(x))||disruption.test(asText(x)));
  const events=w.local.length?extract(pages[1],[names[0]]).filter(x=>
    event.test(asText(x))&&w.local.some(d=>{
      const month=monthName(d).split(" ")[0];
      return asText(x).includes(d)||(asText(x).includes(d.slice(0,4))&&
        (contains(asText(x),month)||contains(asText(x),month.slice(0,3))));
    })):[];
  const reasons:string[]=[];
  const hold=(!!advisory&&(advisory.level>=3||advisory.regional||advisory.unrest))||disruptions.length>0;
  if(advisory?.level===4)reasons.push("Do not travel. Excluded from recommendations.");
  if(advisory?.level===3)reasons.push("Reconsider travel. Excluded from recommendations.");
  if(advisory?.regional)reasons.push("Area-specific restrictions may apply. Compare the full advisory with every stop and transfer.");
  if(advisory?.unrest)reasons.push("U.S. advisory includes unrest.");
  if(hold)reasons.push("Possible warning or recent disruption. Review the affected area and dates before proceeding.");
  const missing=!advisory||advisory.directoryOnly||!recent.length||names.length!==2||!!(w.local.length&&!events.length);
  if(names.length!==2)reasons.push("Specify the city and country to check local conditions.");
  if(advisory?.directoryOnly)reasons.push("U.S. advisory list only. Regional details could not be verified. Review the full country page.");
  if(!advisory)reasons.push("U.S. advisory unavailable or unclear. Use City, Country and check the State Department directly.");
  if(!recent.length)reasons.push("Recent local coverage could not be established.");
  if(!w.local.length)reasons.push("Dates open. Local celebrations, holidays and closures still need a date check.");
  else if(!events.length)reasons.push("No matching calendar leads. Check local and church schedules directly.");

  return {...w,place,checked:new Date().toISOString(),status:hold?"hold":missing?"incomplete":"review",
    advisory,disruptions,events:events.slice(0,5),reasons};
}

// Shared time and call budget across the whole request. Never follow search hits.
export async function screen(items:{place:string;window:Window}[],key:string,signal:AbortSignal,
    send:typeof fetch=fetch,pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))){
  if(!items.length||items.length>3||items.some(i=>!publicPlace(i.place)))throw Error("PLACE");
  const deadline=Date.now()+(items.length===1?9100:17100);
  let stop=false,last=0;
  async function query(q:string,fresh=false){
    if(stop||!key||signal.aborted)return null;
    if(last)await pause(Math.max(0,last+1050-Date.now()));
    const ms=Math.min(2650,deadline-Date.now());
    if(ms<300||signal.aborted)return null;
    const ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,ms);
    signal.addEventListener("abort",abort,{once:true});
    try{
      const url=new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q",q);
      url.searchParams.set("count","10");
      if(fresh)url.searchParams.set("freshness","pw");
      last=Date.now();
      const response=await send(url.href,{headers:{Accept:"application/json","X-Subscription-Token":key},
        cache:"no-store",redirect:"error",signal:ctrl.signal});
      if([401,403,429].includes(response.status))stop=true;
      return await boundedBody(response);
    }catch{return null;}
    finally{clearTimeout(timer);signal.removeEventListener("abort",abort);}
  }
  const checks:JourneyCheck[]=[];
  const advice=new Map<string,ReturnType<typeof usAdvice>>();
  let index:Promise<string>|undefined;
  const directory=()=>index??=loadDirectory(signal,send);
  for(const {place} of items){
    const country=place.split(", ").pop()!;
    if(!advice.has(country))advice.set(country,usAdvice(place,signal,send,directory));
  }
  for(const {place,window:w} of items){
    const official=await advice.get(place.split(", ").pop()!)??null;
    const recent=await query(place+" local security news protests strikes transport disruption",true);
    const months=[...new Set(w.local.map(monthName))].join(" OR ");
    const events=months?await query(place+" ("+months+") official public holidays celebrations diocesan feast festivals processions closures major events"):null;
    checks.push(assess(place,w,official,[recent,events]));
  }
  return checks;
}
// Ranking and permission to prepare an internal proposal are separate decisions.
export function eligible(c:JourneyCheck){
  return !!c.advisory&&c.advisory.level<=2&&c.status==="review"&&(!c.local.length||c.events.length>0);
}
export function planningNotes(c:JourneyCheck){
  return JSON.stringify({advisoryLevel:c.advisory?.level??"unverified",status:c.status,disruptions:c.disruptions.length,dayDates:c.dates,localDates:c.local,calendarReminders:c.observances,
    calendarLeads:c.events.map(x=>asText(x)),gaps:c.reasons});
}
