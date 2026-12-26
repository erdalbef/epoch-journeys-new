import {NextResponse} from "next/server";
import {requireAdminApiAccess} from "@/lib/security/requireAdminApiAccess";
import {db} from "@/lib/db";
import {validStart} from "@/lib/epoch-ai/journeyChecks";
import {boundedBody,publicPlace} from "@/lib/epoch-ai/destinationResearch";
import {mapBraveHotelResults,type WebHotelResult} from "@/lib/epoch-ai/hotelWebResearch";
import {churchSuggestions,massDay} from "@/lib/epoch-ai/hotelChurchPlan";
export const runtime="nodejs";
export const dynamic="force-dynamic";

const response=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:Request) {
  const denied=await requireAdminApiAccess();
  if(denied)return denied;
  if(request.headers.get("origin")!==new URL(request.url).origin)return response({error:"Same origin required."},403);
  if(Number(request.headers.get("content-length"))>2048)return response({error:"Request too large."},413);
  const input=await request.json().catch(()=>null);
  const {tourId,city,country,date}=input??{};
  if(typeof tourId!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(tourId)||!publicPlace(city)||!publicPlace(country)||
     typeof date!=="string"||!validStart(date))return response({error:"Check the tour, city, country and date."},400);
  const info=massDay(date)!;
  try{
    const start=new Date(date+"T00:00:00Z");
    const tour=await db.tour.findUnique({where:{id:tourId},select:{id:true}});
    if(!tour)return response({error:"Tour not found."},404);
    const records=await db.massArrangement.findMany({
      where:{tourId,massDate:{gte:start,lt:new Date(+start+86400000)}},
      select:{churchName:true,massTime:true,status:true,city:true}});
    const existing=records.filter(r=>r.status!=="DECLINED"&&r.status!=="CANCELLED")
      .map(({churchName,status,massTime})=>({churchName,status,massTime}));
    if(existing.length || info.blocked)return response({...info,existing,choices:[],english:[],incomplete:false});
    const excluded=records.filter(r=>!r.city||r.city.trim().toLowerCase()===city.toLowerCase()).map(r=>r.churchName);
    const parishes=await db.supplier.findMany({
      where:{type:"CHURCH_SHRINE",city:{equals:city,mode:"insensitive"}},
      select:{name:true,website:true,city:true,country:true,preferred:true,notes:true,status:true}});
    let pages:WebHotelResult[]=[];
    let incomplete=true;
    const key=process.env.BRAVE_SEARCH_API_KEY?.trim();
    if(key){
      // Only public search terms go to the provider. No parish records, tour
      // identifier, itinerary, pilgrim information or hotel enquiry is sent.
      const url=new URL("https://api.search.brave.com/res/v1/web/search");
      const dateLabel=start.toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
      url.searchParams.set("extra_snippets","true");
      url.searchParams.set("count","10");
      const queries=[
        city+" "+country+' Catholic parish church "private Mass" pilgrim groups visiting priest reservations '+info.day,
        city+" "+country+' Catholic parish cathedral "Mass in English" '+info.day+" "+dateLabel+" diocese schedule"
      ];
      incomplete=false;
      for(const [index,query] of queries.entries()){
        if(index)await new Promise(resolve=>setTimeout(resolve,1050));
        url.searchParams.set("q",query);
        try{
          const result=await fetch(url.href,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(7200),
            headers:{Accept:"application/json","X-Subscription-Token":key}});
          const data=await boundedBody(result);
          if(!data){incomplete=true;break}
          pages=pages.concat(mapBraveHotelResults(data));
        }catch{incomplete=true;break}
      }
    }
    const local={date,city,country};
    return response({...info,existing,choices:churchSuggestions(local,parishes,excluded,pages),
      english:churchSuggestions(local,parishes,excluded,pages,"english"),incomplete});
  }catch{return response({error:"Could not check the tour and Church CRM. Review Mass arrangements before continuing."},503)}
}
