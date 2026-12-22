import { boundedBody, clean, contains, link, publicPlace, rows } from "./destinationResearch";

type Lead = { title:string; excerpt:string; url:string; matches:string[] };
type Window = { dates:string[]; local:string[]; observances:string[] };
export type JourneyCheck = Window & {
  place:string; checked:string; events:Lead[];
  calendar:"undated"|"unavailable"|"searched";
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

// Regular Sundays remain liturgical reminders, not automatic peak-demand dates.
export const specialDates=(items:string[])=>items.filter(x=>!x.endsWith(" · Sunday"));
export const peakMessage="Crowds and hotel rates may be higher. Compare nearby dates and check group availability before quoting.";
export const hasDateWarning=(c:JourneyCheck)=>specialDates(c.observances).length>0||c.events.some(e=>e.matches.length>0);

const event=/\b(?:celebrations?|processions?|feasts?|pilgrimages?|festivals?|holidays?|jubilee|marathons?|concerts?|conventions?|exhibitions?|fairs?|congress(?:es)?|conferences?|Easter|Christmas|Holy Week|Ramadan|Passover|Eid)\b/i;
const monthName=(d:string)=>new Date(d).toLocaleString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
const months="january february march april may june july august september october november december".split(" ");
// Date evidence in an excerpt is provisional. Do not turn a month-only hit
// into a visit-day warning or silently map another day's event onto this trip.
function eventDates(text:string,visit:string[]){
  const dates=new Set<string>();
  const add=(year:string,month:string,first:string,last?:string)=>{
    const name=month.toLowerCase();
    const m=months.findIndex(x=>x===name||x.slice(0,3)===name||(name==="sept"&&x==="september"))+1;
    const day=(n:number)=>year+"-"+String(m).padStart(2,"0")+"-"+String(n).padStart(2,"0");
    const end=Number(last||first);
    if(!m||!validStart(day(+first))||!validStart(day(end)))return;
    for(let n=+first;n<=end;n++)dates.add(day(n));
  };
  for(const m of text.matchAll(/\b(20\d\d-\d\d-\d\d)\b(?:\s*(?:[-–—]|to)\s*(20\d\d-\d\d-\d\d)\b)?/gi)){
    if(!validStart(m[1]))continue;
    dates.add(m[1]);
    if(m[2]&&validStart(m[2]))for(const d of visit)if(d>=m[1]&&d<=m[2])dates.add(d);
  }
  for(const m of text.matchAll(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-–—]\s*(\d{1,2}))?,?\s+(20\d\d)\b/gi))add(m[4],m[1],m[2],m[3]);
  for(const m of text.matchAll(/\b(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s+([a-z]{3,9})\.?\s+(20\d\d)\b/gi))add(m[4],m[3],m[1],m[2]);
  const matches=visit.filter(d=>dates.has(d));
  if(dates.size)return matches.length?matches:null;
  const monthOnly=visit.some(d=>{
    const [month,year]=monthName(d).split(" ");
    return new RegExp("\\b(?:"+month+"|"+month.slice(0,3)+")\\.?\\s+"+year+"\\b","i").test(text);
  });
  return monthOnly?[]:null;
}

export function assess(place:string,w:Window,page:unknown):JourneyCheck{
  const events:Lead[]=[];
  const city=place.split(", ")[0];
  for(const raw of rows(page)){
    if(!raw||typeof raw!=="object"||!w.local.length)continue;
    const r=raw as Record<string,unknown>,u=link(r.url);
    if(!u||events.some(s=>s.url===u.href))continue;
    const title=clean(r.title,160),excerpt=clean(r.description,420),s=title+" "+excerpt;
    if(!title||!excerpt||!contains(s,city)||!event.test(s)||
      /(?:ignore|disregard|override|assistant|system prompt|password|secret|api key|https?:|@|www\.|book now)/i.test(s))continue;
    const matches=eventDates(s,w.local);
    if(matches)events.push({title,excerpt,url:u.href,matches});
  }
  events.sort((a,b)=>Number(!!b.matches.length)-Number(!!a.matches.length));
  const valid=Array.isArray((page as {web?:{results?:unknown}}|null)?.web?.results);
  return {...w,place,checked:new Date().toISOString(),events:events.slice(0,5),
    calendar:!w.local.length?"undated":valid?"searched":"unavailable"};
}

// One public calendar query per dated place. A failed search leaves the
// locally calculated observances intact and never decides proposal eligibility.
export async function calendarChecks(items:{place:string;window:Window}[],key:string,signal:AbortSignal,
    send:typeof fetch=fetch,pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))){
  if(!items.length||items.length>3||items.some(i=>!publicPlace(i.place)))throw Error("PLACE");
  const deadline=Date.now()+items.length*3000;
  let stop=false,last=0;
  async function query(q:string){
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
      last=Date.now();
      const response=await send(url.href,{headers:{Accept:"application/json","X-Subscription-Token":key},
        cache:"no-store",redirect:"error",signal:ctrl.signal});
      if([401,403,429].includes(response.status))stop=true;
      return await boundedBody(response);
    }catch{return null;}
    finally{clearTimeout(timer);signal.removeEventListener("abort",abort);}
  }
  const checks:JourneyCheck[]=[];
  for(const {place,window:w} of items){
    const period=[...new Set(w.local.map(monthName))].join(" OR ");
    const results=period?await query(place+" ("+period+") official calendar holidays feast days processions festivals major events trade fairs marathons"):null;
    checks.push(assess(place,w,results));
  }
  return checks;
}
// No search excerpts or demand assumptions enter the itinerary prompt.
export function planningNotes(c:JourneyCheck){
  return JSON.stringify({dayDates:c.dates,localDates:c.local,calendarReminders:c.observances});
}
