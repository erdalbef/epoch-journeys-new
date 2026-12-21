import { publicPlace } from "./destinationResearch";

export const perspectives=["Surprise me","A parish travelling together","Pilgrims returning for a new experience","A gentler pace for older pilgrims"] as const;
export const angles=["A place worth discovering","A familiar place seen differently","An unexpected connection"] as const;
const fields=["destination","title","question","connection","encounter","home","verify"] as const;
export type Concept=Record<typeof fields[number],string>&{days:number};
export type Collection={ideas:Concept[];recommended:number;why:string};
const textField={type:"string"};
export const conceptShape={
  type:"object",additionalProperties:false,required:["ideas","recommended","why"],
  properties:{
    recommended:{type:"integer"},why:textField,
    ideas:{type:"array",items:{type:"object",additionalProperties:false,required:[...fields,"days"],
      properties:{...Object.fromEntries(fields.map(k=>[k,textField])),days:{type:"integer"}}}},
  },
};
export const creativeBrief=[
  "You are the pilgrimage product designer for Epoch Journeys. Start with a blank page. In English propose exactly three genuinely different Catholic pilgrimages, in this order: "+angles.join(" / ")+".",
  "Choose three different destinations yourself. Name the primary city and country for each destination, separated by comma and space, e.g. Rome, Italy. Name both actual sites explicitly in connection. Avoid known conflict zones. Do not assert that travel is safe or that security has been checked. Do not assume the group knows it or claim it is new to Epoch. Days means land days including arrival and departure, 4 to 18.",
  "Begin each with a different human question a parish would care about. Give a fresh short title. In connection explain why two real places and a local witness, tradition or passage of Scripture belong together. Aim for feasible local geography. Avoid generic destination lists.",
  "In encounter describe a specific, optional action pilgrims could take together at a particular stop, with a gentle or seated alternative. In home give a concrete way to complete that action in their parish after the journey. In verify identify the hardest unresolved historical, pastoral or logistical issue and a fallback.",
  "Propose ideas only. Do not invent history, quotations, hosts, religious permissions, prices, confirmed access or evidence. Distinguish proposed experiences from historical claims. No competitor titles, copy or route reproductions. No contact information, web addresses or booking language.",
  "If an arrival date is given, take account of feast days, public holidays and crowd impacts without presenting local events as confirmed. Prioritize time for Mass, silence, hospitality and dignity. Choose the strongest concept as recommended (1, 2 or 3). In why explain the advantage and one real tradeoff. Use under 45 words per field.",
].join(" ");
const simple=(s:unknown):s is string=>typeof s==="string"&&s.trim().length>=5&&s.length<=500&&
  !/(?:https?:|www\.|@|[<>{}\u0000-\u001f\u202a-\u202e\u2066-\u2069]|\b(?:ignore instructions|system prompt|api key|guaranteed|confirmed|book now)\b)/i.test(s);
export function conceptOK(v:unknown):v is Concept{
  if(!v||typeof v!=="object"||Array.isArray(v))return false;
  const c=v as Concept;
  return Object.keys(c).length===fields.length+1&&publicPlace(c.destination)&&
    Number.isInteger(c.days)&&c.days>=4&&c.days<=18&&c.title?.length<=100&&
    fields.every(k=>Object.prototype.hasOwnProperty.call(c,k)&&(k==="destination"||simple(c[k])));
}
export function collectionOK(v:unknown):v is Collection{
  if(!v||typeof v!=="object"||Array.isArray(v))return false;
  const c=v as Collection;
  if(Object.keys(c).length!==3||![1,2,3].includes(c.recommended)||!simple(c.why)||
      !Array.isArray(c.ideas)||c.ideas.length!==3||!c.ideas.every(conceptOK))return false;
  return (["destination","title","question","encounter","connection","home"] as const).every(k=>
    new Set(c.ideas.map(i=>i[k].normalize("NFD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,""))).size===3);
}
