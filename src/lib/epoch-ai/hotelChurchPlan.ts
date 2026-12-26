import {churchProfile,conflictingChurch} from "./churchReview";
import {link} from "./destinationResearch";
import {validStart,visitWindow} from "./journeyChecks";
import type {WebHotelResult} from "./hotelWebResearch";

export type MassSearch={city:string;country:string;date:string};
type Parish={name:string;city:string|null;country:string|null;status:string;notes:string|null;website:string|null;preferred:boolean};
export type ChurchChoice={name:string;source?:string;basis:string;timing:string;reviewed:boolean};
export type MassSuggestions={
  day:string; calendar:string[]; existing:{churchName:string;status:string;massTime:string|null}[];
  choices:ChurchChoice[]; english:ChurchChoice[]; incomplete:boolean; blocked:boolean;
};

export function massDay(date:string) {
  if(!validStart(date)) return;
  const when=new Date(date+"T12:00:00Z");
  const day=when.toLocaleDateString("en-GB",{weekday:"long",timeZone:"UTC"});
  const calendar=visitWindow([date]).observances;
  return {day,calendar,blocked:calendar.some(s=>s.includes("Good Friday")),
    special:calendar.some(s=>!s.endsWith(" · Sunday"))};
}
const fold=(v:string)=>v.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
const identity=(v:string)=>fold(v).replace(/\bs ta\b/g,"sta").replace(/\b(saint|sankt|sankta|st|sta)\b/g,"st")
  .replace(/\b(roman|catholic|church|parish|cathedral|katolska|kyrka|kyrkan|domkyrka|domkyrkan|forsamling)\b/g,"").replace(/\s+/g," ").trim();
const sameName=(a:string,b:string)=>Boolean(identity(a)) && identity(a)===identity(b);
function exactDate(line:string,date:string) {
  const d=new Date(date+"T12:00:00Z");
  return line.includes(date) || ["en-GB","en-US"].some(locale=>
    (" "+fold(line)+" ").includes(" "+fold(d.toLocaleDateString(locale,{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}))+" "));
}
const church=/\b(?:church|cathedral|parish|basilica|shrine|chapel|iglesia|catedral|parroquia|santuario|chiesa|basilica|parrocchia|église|eglise|cathédrale|igreja|kirche|domkyrka|församling|kyrka)\b/i;
const catholic=/\b(?:catholic|catholique|cattolic[ao]|cat[oó]lic[ao]|katholisch\w*|katolsk\w*)\b/i;
const liturgy=/\b(?:Mass(?:es)?|Messe|Messa|Misa|Missa|Mässa|Mässor)\b/i;

const week=[
  "sundays?|sonntag|dimanche|domingo|domenica|sondag|niedziela",
  "mondays?|montag|lundi|lunes|lunedi|mandag|poniedzialek",
  "tuesdays?|dienstag|mardi|martes|martedi|tisdag|wtorek",
  "wednesdays?|mittwoch|mercredi|miercoles|mercoledi|onsdag|sroda",
  "thursdays?|donnerstag|jeudi|jueves|giovedi|torsdag|czwartek",
  "fridays?|freitag|vendredi|viernes|venerdi|fredag|piatek",
  "saturdays?|samstag|samedi|sabado|sabato|lordag|sobota",
];
function matchesWeekday(text:string,date:string) {
  const local=fold(text);
  return new RegExp("\\b("+week[new Date(date+"T12:00:00Z").getUTCDay()]+")\\b","i").test(local);
}

export function churchSuggestions(input:MassSearch,parishes:Parish[],excluded:string[],pages:WebHotelResult[],purpose:"private"|"english"="private") {
  const {city,country,date}=input;
  const privateRequest=purpose==="private";
  const info=massDay(date);
  if(!info || info.blocked) return [];
  const matches=(v:string)=>(" "+fold(v)+" ").includes(" "+fold(city)+" ");
  const local=parishes.filter(p=>fold(p.city??"")===fold(city) && (!p.country||fold(p.country)===fold(country)));
  const barred=[...excluded];
  const refused:string[]=[];
  const candidates=new Map<string,ChurchChoice & {rank:number}>();
  const eligible=local.filter(p=>{
    const profile=churchProfile(p.notes).profile;
    if(p.status!=="ACTIVE"||profile.affiliation==="Other denomination"||conflictingChurch(p.name)){
      barred.push(p.name);return false;
    }
    return profile.affiliation==="Catholic" && profile.date<=new Date().toISOString().slice(0,10);
  });
  function add(name:string,source:string|undefined,timing:string,score:number,basis:string) {
    const key=identity(name);
    if(!key || conflictingChurch(name) || barred.some(n=>sameName(n,name)))return;
    const crm=eligible.find(p=>sameName(p.name,name));
    const rank=score+(crm?8:0)+(crm?.preferred?2:0);
    if((candidates.get(key)?.rank??-1)>=rank)return;
    candidates.set(key,{name:crm?.name??name,source,timing,basis,rank,reviewed:Boolean(crm)});
  }
  if(privateRequest) for(const parish of eligible) {
    const profile=churchProfile(parish.notes).profile;
    add(parish.name,link(parish.website)?.href??link(profile.source)?.href,
      "Ask the parish whether our priest may celebrate private Mass on "+date+".",12,"Catholic affiliation reviewed in Church CRM");
  }

  // The diocese publishes a weekly English schedule. Never infer an
  // exceptional or holiday service from a weekly listing.
  if(fold(city)==="stockholm" && /^(sweden|sverige)$/.test(fold(country))  ) {
    const source="https://www.katolskakyrkan.se/missions/english-mission";
    if(privateRequest) {
      const note="Private Mass availability and visiting priest permission need confirmation.";
      add("Saint Eugenia Catholic Church","https://sanktaeugenia.se/om-oss/kontakta-expeditionen/",note,10,"Parish office");
      add("Saint Erik Catholic Cathedral","https://www.katolskadomkyrkan.se/contact-us-five",note,10,"Cathedral office");
    } else if(!info.special) {
      if(info.day==="Sunday")add("Saint Eugenia Catholic Church",source,"Sunday at 18:00 in English",32,"Diocesan weekly schedule");
      if(info.day==="Saturday")add("Saint Erik Catholic Cathedral",source,"Saturday at 17:00 in English",32,"Diocesan weekly schedule");
    }
  }

  for(const page of pages){
    const url=link(page.url);
    if(!url||!matches(page.title+" "+page.description+" "+url.pathname)||
       conflictingChurch(page.title+" "+page.description))continue;
    const parts=page.title.split(/\s*(?:[|·–—]|\s-\s)\s*/);
    const raw=parts.find(t=>church.test(t)&&!/^mass (?:schedule|times|in)\b/i.test(t));
    const name=raw?.replace(/^(?:mass times|mass schedule|contact us)\s*[:»]\s*/i,"").split(",")[0].trim();
    if(!name || name.length<6 || name.length>110 || /\b(?:churches|best|hotels?|top|guide|tripadvisor|directory|wikipedia|near me|reviews?|photos|mass times|mass schedule)\b/i.test(name))continue;
    if(!catholic.test(page.title+" "+page.description) || !liturgy.test(page.description))continue;
    const text=page.description;
    const pieces=text.split(/\s*…\s*|[;\n]|\.\s+(?=[A-Z])/);
    const negative=/\b(?:cancelled|canceled|no mass(?:es)?|closed|suspended|not available|except|cancelada|annulée|no services?|excluding|not on)\b/i;
    const refusal=/\b(?:no private mass(?:es)?|private mass(?:es)? (?:are |is )?(?:unavailable|not (?:allowed|permitted|possible|available|offered))|cannot (?:host|offer|arrange)|not accepting|no visiting priests?)\b/i;
    if(privateRequest && pieces.some(t=>refusal.test(t) && (!/\b20\d\d\b/.test(t)||exactDate(t,date)))) {
      refused.push(name);continue;
    }
    if(pieces.some(t=>negative.test(t) && exactDate(t,date))) {refused.push(name);continue}
    const relevant=pieces.filter(line=>liturgy.test(line) && !negative.test(line) &&
      !/\b(?:confession|adoration|office hours|funeral)\b/i.test(line));
    const weekly=(line:string)=>!info.special && !/\b(?:20\d{2}|first|second|third|fourth|last|summer|winter|holiday|easter|christmas)\b/i.test(line) &&
      matchesWeekday(line,date);
    const privateTerms=/\b(?:private (?:holy )?mass(?:es)?|mass(?:es)? for (?:visiting |pilgrim )?groups?|group mass(?:es)?|visiting priests?|pilgrimage groups?|pilgrim groups?|celebrate (?:their|your) own mass)\b/i;
    if(privateRequest) {
      const policy=relevant.filter(t=>privateTerms.test(t) && !refusal.test(t));
      const dated=policy.some(t=>exactDate(t,date));
      const regular=policy.some(weekly);
      const general=policy.some(t=>!/\b(?:20\d{2}|sundays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?)\b/i.test(t));
      if(!dated&&!regular&&!general)continue;
      const reason=dated?"Private or group Mass mentioned for this date":regular?"Group Mass information for "+info.day:"Visiting priest or private Mass information";
      add(name,url.href,"Ask the parish to confirm a private time on "+date+".",dated?65:regular?50:35,reason);
    } else {
      // Do not infer language from the page language or a different service.
      const english=relevant.filter(t=>!privateTerms.test(t) &&
        /\b(?:english(?:[- ]language)? (?:holy )?mass(?:es)?|mass(?:es)? (?:celebrated )?in english|mass(?:es)?\s*[(]english[)]|misa en ingl[eé]s|messe en anglais|messa in inglese|missa em ingl[eê]s|mässa på engelska)\b/i.test(t) &&
        !/\b(?:no english|not in english|not celebrated|no concelebration)\b/i.test(t) &&
        week.filter(w=>new RegExp("\\b("+w+")\\b","i").test(fold(t))).length<=1);
      const exact=english.find(t=>exactDate(t,date));
      const selected=exact??english.find(weekly);
      if(!selected)continue;
      const times=selected.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*[ap]\.?m\.?)?|\b(?:1[0-2]|[1-9])\s*[ap]\.?m\.?/gi)??[];
      const time=times.length===1 && !/\b(?:italian|spanish|polish|swedish|french|german|latin)\b/i.test(selected)?" at "+times[0]:"";
      add(name,url.href,(exact?date:info.day)+time+" · Mass in English",exact?45:20,exact?"Published date":"Weekly listing");
    }
  }
  return [...candidates.values()].filter(c=>!refused.some(n=>sameName(c.name,n))).sort((a,b)=>b.rank-a.rank||a.name.localeCompare(b.name)).slice(0,3)
    .map(({name,source,basis,timing,reviewed})=>({name,source,basis,timing,reviewed}));
}
