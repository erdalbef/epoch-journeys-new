// Server use only. Read country pages directly. Never follow user or search result URLs.
import { contains, norm, publicPlace } from "./destinationResearch";
const prefix="https://travel.state.gov/en/international-travel/travel-advisories/";
export type Advisory={directoryOnly?:boolean;country:string;level:number;issued:string;url:string;action:string;regional:boolean;unrest:boolean};
const levels=["","Exercise normal precautions","Exercise increased caution","Reconsider travel","Do not travel"];

export function countryFor(place:string){
  if(!publicPlace(place))return "";
  const part=place.split(", ").pop()!;
  return part.trim();
}
function countryPage(country:string){
  const slug=norm(country).replace(/ /g,"-");
  return /^[a-z]+(-[a-z]+)*$/.test(slug)?prefix+slug+".html":"";
}

// Match the current advisory block, excluding site navigation, legend and historical levels.
// A missing or changed page layout requires manual review. No inferred levels.
export function readAdvisory(country:string,html:string):Advisory|null{
  const url=countryPage(country);
  if(!url||!html||html.length>1500000)return null;
  const plain=html.replace(/&#(?:45|x2d);/gi,"-").replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi," ")
    .replace(/<[^>]*>/g," ").replace(/&(?:nbsp|#160|#xa0);/gi," ")
    .replace(/&(?:ndash|mdash|#8211|#8212);/gi,"-").replace(/\s+/g," ").trim();
  const p=plain.search(/travel advisory\s*[-–—]\s*.{1,135}?\bLevel\s*:?\s*[1-4]\s*[-–—:]/i);
  if(p<0)return null;
  const current=plain.slice(p).split(/if you decide to travel|scroll to review full advisory|travel advisory levels|about (?:the )?country|travel requirements/i)[0];
  const head=current.slice(0,420).match(/^travel advisory\s*[-–—]\s*.{1,135}?\bLevel\s*:?\s*([1-4])\s*[-–—:]\s*([a-z ]+?)\s*(?:[1-4]\s*)?Date issued\s*:\s*([a-z]+ \d{1,2}, 20\d\d)/i);
  if(!head||(!contains(current.slice(0,head[0].length),country)&&
    !contains(plain.slice(0,350),country+" Travel Advisory")&&
    !contains(current.slice(head[0].length,head[0].length+500),"in "+country)&&
    !contains(current.slice(head[0].length,head[0].length+500),"to "+country)))return null;
  const level=Number(head[1]),issued=head[3],time=Date.parse(issued+" UTC");
  if(norm(head[2])!==norm(levels[level])||!Number.isFinite(time)||time>Date.now()+86400000||
    new Date(time).toLocaleString("en-US",{month:"long",day:"numeric",year:"numeric",timeZone:"UTC"})!==issued)return null;
  const body=current.slice(head[0].length);
  if(body.length<45||!/advisory summary|if you|due to|normal precautions|increased caution|reconsider travel|do not travel/i.test(body))return null;
  const regional=/risks? in specific areas|some areas|increased risk|level\s*:?\s*[34]\b|do not travel|reconsider travel|travel restrictions|higher risk/i.test(body);
  return {url,country,issued,level,action:levels[level],regional,unrest:/\bunrest\s*\(\s*U\s*\)/i.test(body)};
}
async function page(url:string,signal:AbortSignal,send:typeof fetch,timeout:number){
  if(!url||signal.aborted)return null;
  const ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,timeout);
  signal.addEventListener("abort",abort,{once:true});
  try {
    const response=await send(url,{headers:{Accept:"text/html"},cache:"no-store",redirect:"error",signal:ctrl.signal});
    if(response.status!==200||response.redirected||(response.url&&response.url!==url)||!response.body||
       !response.headers.get("content-type")?.toLowerCase().startsWith("text/html")){
      await response.body?.cancel();return null;
    }
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let html="",bytes=0;
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>1500000){await reader.cancel();return null;}
        html+=decoder.decode(value,{stream:true});
      }
      return html+decoder.decode();
    }finally{reader.releaseLock();}
  }catch{return null;}
  finally{clearTimeout(timer);signal.removeEventListener("abort",abort);}
}

// One shared official index per batch if a country page cannot be read.
// Never infer regional clearance from an index row or a search snippet.
const indexURL="https://travel.state.gov/en/international-travel/travel-advisories.html";
export async function loadDirectory(signal:AbortSignal,send:typeof fetch=fetch){
  return (await page(indexURL,signal,send,2300))||"";
}
export function directoryEntry(country:string,html:string):Advisory|null{
  if(!country||!html||html.length>1500000)return null;
  const text=(s:string)=>s.replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/\s+/g," ").trim();
  const hits:Advisory[]=[];
  const table=html.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
  for(const row of table.split(/<tr\b[^>]*>/i).slice(1)){
    const cells=Array.from(row.split(/<\/tr>/i)[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>text(m[1]));
    if(norm(cells[0]||"")!==norm(country))continue;
    const m=cells[1]?.match(/^Level\s*([1-4])\s*[:–—-]\s*([a-z ]+)$/i);
    const date=cells[3]?.match(/^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/);
    if(cells.length!==4||!m||!date||norm(m[2])!==norm(levels[Number(m[1])]))return null;
    const d=new Date(Date.UTC(+date[3],+date[1]-1,+date[2]));
    if(d.getUTCFullYear()!==+date[3]||d.getUTCMonth()+1!==+date[1]||d.getUTCDate()!==+date[2]||+d>Date.now()+86400000)return null;
    const level=Number(m[1]);
    hits.push({country,level,issued:d.toLocaleDateString("en-US",{timeZone:"UTC",month:"long",day:"numeric",year:"numeric"}),
      url:indexURL,action:levels[level],directoryOnly:true,unrest:/\bunrest\b/i.test(cells[2]),regional:false});
  }
  return hits.length===1?hits[0]:null;
}
export async function usAdvice(place:string,signal:AbortSignal,send:typeof fetch=fetch,directory?:()=>Promise<string>){
  const country=countryFor(place),url=countryPage(country);
  if(!url||signal.aborted)return null;
  const html=await page(url,signal,send,4200);
  const detail=html?readAdvisory(country,html):null;
  if(detail||signal.aborted||!directory)return detail;
  return directoryEntry(country,await directory());
}
