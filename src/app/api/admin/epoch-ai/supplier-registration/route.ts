import {createHmac, timingSafeEqual} from "node:crypto";
import {getServerSession} from "next-auth";
import {NextResponse} from "next/server";
import {z} from "zod";
import {authOptions} from "@/lib/authOptions";
import {db} from "@/lib/db";
import {checkRateLimit} from "@/lib/rate-limit";
import {requireAdminApiAccess} from "@/lib/security/requireAdminApiAccess";
import {isRequestWithinLimit} from "@/lib/security/requestBodyLimit";
import {keyOf,registration, type Registration} from "@/lib/epoch-ai/supplierRegistration";
import {conflicts,visibleIdentity} from "@/lib/epoch-ai/supplierRegistrationServer";

import {prepareSupplier,readIntake} from "@/lib/epoch-ai/supplierAiIntake";
import {ImportError} from "@/lib/epoch-ai/supplierImportServer";
import {maxHotelOfferRequestSize} from "@/lib/epoch-ai/receivedHotelOffer";

export const runtime="nodejs";
export const maxDuration=75;
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const requestSchema=z.discriminatedUnion("action",[
  z.object({action:z.literal("categories")}).strict(),
  z.object({action:z.literal("review"),draft:registration}).strict(),
  z.object({action:z.literal("approve"),draft:registration,
    approval:z.literal("REGISTER_INACTIVE_SUPPLIER"),expires:z.number().int(),
    approveCategory:z.boolean(),token:z.string().regex(/^[0-9a-f]{64}$/)}).strict(),
]);
function sign(secret:string,actor:string,draft:Registration,expires:number){
  return createHmac("sha256",secret)
    .update(JSON.stringify(["supplier-registration-v1",actor,draft,expires])).digest("hex");
}

export async function POST(request:Request){
  const denied=await requireAdminApiAccess();
  if(denied)return denied;
  if(request.headers.get("origin")!==new URL(request.url).origin)return reply({error:"Same origin required."},403);
  const mime=request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const analyze=mime==="multipart/form-data";
  if(!analyze&&mime!=="application/json")return reply({error:"Invalid registration format."},415);
  if(!await isRequestWithinLimit(request,analyze?maxHotelOfferRequestSize:24576))return reply({error:"Registration is too large."},413);
  try{
    const actor=(await getServerSession(authOptions))?.user?.id;
    if(!actor)return reply({error:"Admin identity required."},403);
    if(!checkRateLimit("supplier-registration:"+actor,45,60000).allowed)
      return reply({error:"Wait a minute before trying again."},429);
    const secret=process.env.NEXTAUTH_SECRET;
    if(analyze){
      if(!secret)return reply({error:"Registration review is unavailable."},503);
      if(!checkRateLimit("supplier-intake:"+actor,6,600000).allowed)return reply({error:"Please wait before analyzing another supplier."},429);
      const form=await request.formData().catch(()=>null);
      if(!form)return reply({error:"Invalid supplier source."},400);
      const {lookup}=readIntake(form);
      if(lookup){
        const matches=await conflicts(db,{name:lookup});
        if(matches.length)return reply({matches});
      }
      const prepared=await prepareSupplier(form);
      return await reviewDraft(prepared.draft,actor,secret,prepared.references);
    }
    const result=requestSchema.safeParse(await request.json().catch(()=>null));
    if(!result.success)return reply({error:"Check the supplier name, location, category and distinct service names."},400);
    const input=result.data;
    if(input.action==="categories")return reply({categories:await db.supplierCategory.findMany({
      select:{id:true,name:true},orderBy:{name:"asc"},
    })});
    const draft=input.draft;
    if(!secret)return reply({error:"Registration review is unavailable."},503);
    if(input.action==="review"){
      if(draft.source.startsWith("AI_"))return reply({error:"Prepare this source with Epoch AI first."},400);
      return await reviewDraft(draft,actor,secret);
    }
    if(input.expires<=Date.now() || !timingSafeEqual(Buffer.from(input.token),
      Buffer.from(sign(secret,actor,draft,input.expires))))
      return reply({error:"Review the current supplier details again."},409);
    const creating=Boolean(draft.category && !draft.categoryId);
    if(creating!==input.approveCategory)return reply({error:"Confirm the new category separately."},400);
    const outcome=await db.$transaction(async tx=>{
      const matches=await conflicts(tx,draft);
      if(matches.length)return {matches};
      let categoryId:string|null=null;
      if(draft.category) {
        const nameKey=keyOf(draft.category);
        const category=await tx.supplierCategory.findUnique({where:{nameKey}});
        if(creating && !category){
          categoryId=(await tx.supplierCategory.create({
            data:{name:draft.category,nameKey,createdById:actor},select:{id:true},
          })).id;
        }else if(!creating && category?.id===draft.categoryId && category.name===draft.category){
          categoryId=category.id;
        }else return {changed:true};
      }
      const supplier=await tx.supplier.create({
        data:{name:draft.name,type:draft.type,city:draft.city||null,country:draft.country||null,
          status:"INACTIVE",preferred:false,
          registration:{create:{actor:{connect:{id:actor}},source:draft.source,purpose:draft.purpose,
            ...(categoryId?{category:{connect:{id:categoryId}}}:{}),
            snapshot:{...draft,categoryId,createdCategory:creating,status:"INACTIVE",servicesActive:false}}},
          services:{create:draft.services.map(s=>({name:s.name,type:s.type,isActive:false}))}},
        select:visibleIdentity,
      });
      return {supplier};
    },{isolationLevel:"Serializable"});
    if(outcome.changed)return reply({error:"Category changed. Check the current category and review again."},409);
    if(outcome.matches)return reply(outcome,409);
    return reply(outcome,201);
  }catch(error){
    if(analyze){
      if(error instanceof ImportError)return reply({error:error.message},400);
      return reply({error:"Epoch AI could not prepare this supplier. Nothing was saved."},502);
    }
    const code=error && typeof error==="object" && "code" in error?error.code:null;
    if(code==="P2034"||code==="P2002")return reply({error:"CRM changed. Search and review again."},409);
    return reply({error:"Registration could not be confirmed. Check CRM before retrying."},500);
  }
}

async function reviewDraft(draft:Registration,actor:string,secret:string,references?:{url:string;title:string}[]){
  const matches=await conflicts(db,draft);
  if(matches.length)return reply({matches});
  if(draft.category){
    const found=await db.supplierCategory.findUnique({where:{nameKey:keyOf(draft.category)}});
    if(draft.categoryId && draft.categoryId!==found?.id)
      return reply({error:"Category changed. Reopen registration."},409);
    if(found){draft.categoryId=found.id;draft.category=found.name;}
  }
  const expires=Date.now()+10*60*1000;
  return reply({draft,expires,token:sign(secret,actor,draft,expires),...(references?{references}:{})});
}
