import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/epoch-ai/trustedOrigin";
import { checkEpochAiRateLimit } from "@/lib/epoch-ai/aiRateLimit";
import { publicVisit, researchBatchSize } from "@/lib/epoch-ai/feeResearch";
import { bookingLabel, publicUrl, visitKey } from "@/lib/epoch-ai/entranceFees";
import { catalogueFields, feeTour, findFeeLeads, researchFees, resolveFee, scheduled, visitSchema } from "@/lib/epoch-ai/entranceFeeServer";

export const runtime="nodejs";
const selection={tourId:z.string().trim().min(1).max(128),tourVersion:z.string().datetime()};
const common={...selection,
  day:z.number().int().min(1).max(99),visit:visitSchema};
const schema=z.discriminatedUnion("action",[
  z.object({...selection,action:z.literal("research"),visits:z.array(
    visitSchema.extend({day:common.day})).min(1).max(researchBatchSize)}).strict(),
  z.object({...common,action:z.literal("search")}).strict(),
  z.object({...common,action:z.literal("approve"),approved:z.literal(true),
    version:z.string().max(40),amount:z.string().regex(/^(?:\d{1,10}(?:\.\d{1,2})?)?$/),
    currency:z.string().regex(/^[A-Z]{3}$/),booking:z.string().max(600),source:z.string().max(600)}).strict()
]);
const reply=(value:object,status=200)=>NextResponse.json(value,{status,headers:{"Cache-Control":"no-store"}});
const fail=(error:string,status=400)=>reply({error},status);
const conflict=()=>fail("Catalogue entry changed or already exists. Refresh before approving.",409);

export async function POST(request:Request){
  const denied=await requireAdminApiAccess();
  if(denied)return denied;
  if(!isTrustedEpochAiOrigin(request.headers.get("origin"),{nextAuthUrl:process.env.NEXTAUTH_URL,
    publicAppUrl:process.env.NEXT_PUBLIC_APP_URL,allowedOrigin:process.env.EPOCH_AI_ALLOWED_ORIGIN}))
    return fail("Invalid request origin.",403);
  const actor=(await getServerSession(authOptions))?.user?.id;
  if(!actor)return fail("Sign in again.",401);
  if(!request.headers.get("content-type")?.includes("application/json")||Number(request.headers.get("content-length"))>12000)
    return fail("Invalid request.");
  const input=schema.safeParse(await request.json().catch(()=>null));
  if(!input.success)return fail("Check the visit and approval fields.");
  const data=input.data;
  try{
    const tour=await feeTour(data.tourId);
    const visits=data.action==="research"?data.visits:[{...data.visit,day:data.day}];
    if(!tour || tour.version!==data.tourVersion || visits.some(v=>!scheduled(tour.days[v.day-1]?.text||"",v.name)))
      return fail("The visit or itinerary changed. Run Entrance fees again.",409);
    if(data.action==="research"){
      if(!visits.every(publicVisit))return fail("Use public attraction, city and country names only.");
      const key=process.env.BRAVE_SEARCH_API_KEY?.trim();
      if(!key)return fail("Search unavailable. You can still review each visit.",503);
      const unique=Array.from(new Map(visits.map(v=>[visitKey(v),v])).values());
      const records=await db.attractionEntranceFee.findMany({select:catalogueFields,take:5001});
      if(records.length>5000)return fail("Review the catalogue before searching.",409);
      const rows=unique.map(v=>resolveFee(v,records));
      if(rows.some(r=>r.state==="review" || (r.amount!==null && r.booking)))
        return fail("Catalogue changed. Run Entrance fees again.",409);
      if(!(await checkEpochAiRateLimit(actor)).allowed)return fail("Search limit reached. Continue later.",429);
      const signal=AbortSignal.any([request.signal,AbortSignal.timeout(32000)]);
      return reply(await researchFees(rows,tour.days,key,signal));
    }
    const visit={...data.visit,day:data.day};
    if(!visit.city||!visit.country)return fail("Enter the city and country.");
    if(data.action==="search"){
      if(!publicVisit(visit))return fail("Search requires public place names only.");
      const key=process.env.BRAVE_SEARCH_API_KEY?.trim();
      if(!key)return fail("Search is unavailable. You can enter a verified price or link.",503);
      if(!(await checkEpochAiRateLimit(actor)).allowed)return fail("Search limit reached. Try again later.",429);
      return reply({leads:await findFeeLeads(visit,key,AbortSignal.timeout(8000))});
    }

    const booking=publicUrl(data.booking),source=publicUrl(data.source);
    if((data.booking&&!booking)||(data.source&&!source))return fail("Use a public HTTPS page without private or session parameters.");
    if(!data.amount&&!booking)return fail("Check at least one fee or booking link.");
    return await db.$transaction(async tx=>{
      const live=await tx.tour.findUnique({where:{id:data.tourId},select:{updatedAt:true}});
      if(live?.updatedAt.toISOString()!==data.tourVersion)return fail("Tour changed. Repeat the review.",409);
      const records=await tx.attractionEntranceFee.findMany({select:catalogueFields,take:5001});
      if(records.length>5000)return fail("Review this entry in the catalogue.",409);
      const row=resolveFee(visit,records);
      if(row.state==="review"||row.version!==data.version)return conflict();
      const lookupKey=visitKey(visit);
      const old=records.find(r=>r.lookupKey===lookupKey);
      if(Boolean(old)!==Boolean(data.version))return conflict();
      if((old?.admissionFee!=null&&data.amount)||(row.booking&&booking))return conflict();
      if(booking && old?.notes?.includes(bookingLabel))return conflict();
      const additions=[booking?bookingLabel+booking:"",
        "Epoch AI approval "+new Date().toISOString()+" · "+actor+" · tour "+data.tourId+" · day "+data.day+
        (data.amount?" · "+data.currency+" "+data.amount:"")+(booking?" · booking link":""),
        source?"Source: "+source:""].filter(Boolean);
      if(/[\r\n]/.test(data.tourId))return fail("Invalid tour.");
      const notes=[old?.notes,...additions].filter(Boolean).join("\n");
      if(notes.length>2000)return fail("Notes are full. Review this attraction in the catalogue.");
      const rate=data.amount?{admissionFee:data.amount,currency:data.currency}:{};
      const saved=old ? await tx.attractionEntranceFee.update({
        where:{id:old.id,updatedAt:old.updatedAt,isActive:true},data:{...rate,notes},select:catalogueFields
      }) : await tx.attractionEntranceFee.create({
        data:{...data.visit,lookupKey,isActive:true,currency:data.currency,...rate,notes},select:catalogueFields
      });
      return reply({row:resolveFee(visit,[saved])});
    },{isolationLevel:"Serializable"});
  }catch(error){
    if(error && typeof error==="object" && "code" in error && ["P2002","P2025","P2034"].includes(String(error.code)))return conflict();
    return fail(data.action!=="approve"?"Search unavailable. Try again later.":"Could not confirm save. Check the catalogue.",503);
  }
}
