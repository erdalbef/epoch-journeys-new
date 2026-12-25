import "server-only";
import type {Prisma} from "@prisma/client";
import {sameIdentity,type Identity} from "./supplierRegistration";

export const visibleIdentity={id:true,name:true,type:true,city:true,country:true,status:true} as const;
// The same guard runs during review and again inside the serializable write.
// Fetch only identity columns. Do not expose internal codes or legal identifiers.
export async function conflicts(client:Pick<Prisma.TransactionClient,"supplier">,draft:Identity) {
  const identities=await client.supplier.findMany({
    select:{...visibleIdentity,legalName:true,code:true},orderBy:{id:"asc"},
  });
  return identities.filter(row=>sameIdentity(draft,row)).slice(0,10)
    .map(({id,name,city,country,type,status})=>({id,name,city,country,type,status}));
}
