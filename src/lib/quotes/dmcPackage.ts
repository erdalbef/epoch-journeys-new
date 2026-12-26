import {z} from "zod";
const number=z.number().int().min(0).max(10000);
const price=z.string().regex(/^\d{1,8}(?:[.]\d{1,2})?$/);
export const dmcRate=z.object({
  reference:z.string().trim().min(1).max(120),coverage:z.string().trim().min(1).max(900),
  tour:z.string().min(1),currency:z.string().regex(/^[A-Z]{3}$/),start:z.iso.date(),end:z.iso.date(),
  paying:number.min(1),complimentary:number,free:number,
  basis:z.enum(["GROUP","PILGRIM"]),net:price,single:price,extra:price
}).strict().refine(r=>r.start<=r.end&&Number(r.net)>0&&r.free<=r.complimentary&&
  (r.basis==="PILGRIM"||r.free===0)&&(r.complimentary>0||Number(r.extra)===0));
export type DmcRate=z.infer<typeof dmcRate>;
export type DmcContext=Pick<DmcRate,"tour"|"currency"|"start"|"end"|"paying"|"complimentary">;
const cents=(s:string)=>Math.round(Number(s)*100);
export function packageTotal(r:DmcRate){
  const units=r.basis==="GROUP"?1:r.paying+r.complimentary-r.free;
  return (units*cents(r.net)+cents(r.extra))/100;
}
export function matchesGroup(r:DmcRate,c:DmcContext){
  return r.tour===c.tour&&r.start===c.start&&r.end===c.end&&r.currency===c.currency&&
    r.paying===c.paying&&r.complimentary===c.complimentary;
}
export function singleExtra(rows:readonly {dmc?:DmcRate}[]){
  return rows.reduce((v,row)=>v+(row.dmc?Number(row.dmc.single):0),0);
}
