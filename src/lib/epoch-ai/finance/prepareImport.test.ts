import { afterEach, describe, expect, it, vi } from "vitest";
import { buildImportPreview } from "./importPreview";
import { reviewRows } from "./batchReview";
import { inspectDraft, prepare, proposal, type Job, type Checks } from "./prepareImport";
import { movementHints, paymentInput } from "./importPaymentHints";

const data={documentType:"FINAL_INVOICE",supplierName:"Fictional",invoiceNumber:"INV-12345",invoiceDate:"2026-10-31",currency:"EUR",invoiceTotal:"100.00"};
const sample={draft:data,original:data,duplicates:[]};
const row={id:"row",transactionDate:new Date("2026-11-02"),direction:"OUT",amount:100,currency:"EUR",matchStatus:"UNMATCHED",matchedBankTransactionId:null,reference:"INV-12345",description:"Fictional"};
const input=paymentInput.parse(data);
const jobs=async(n:number):Promise<Job[]>=>{
  const files=Array.from({length:n},(_,i)=>new File(["%PDF-"+i],i+".pdf"));
  return reviewRows(await buildImportPreview(files),files).map(item=>({item}));
};
const events=()=>({progress:vi.fn(),extracted:vi.fn(),complete:vi.fn()});
const crm={supplierName:data.supplierName,truncated:false,identityVerified:false,automaticAction:false,searchScope:"EXACT_COMMERCIAL_OR_LEGAL_NAME",candidates:[]};
const finance={automaticAction:false,entityScopeVerified:false,searchedReference:data.invoiceNumber,documents:[],sales:[],expenses:[],payables:[],truncated:{documents:false,sales:false,expenses:false,payables:false}};
const bank={automaticAction:false,entityScopeVerified:false,available:true,limited:false,hints:[]};
const ai={draft:{...data,evidence:null,serviceDescription:null},possibleDuplicates:[]};
afterEach(()=>{vi.unstubAllGlobals()});
describe("sample preparation",()=>{
  it("sends one exact original only to recognition and metadata only internally",async()=>{
    const responses=[ai,crm,finance,bank],calls=vi.fn(async (_path:string,_opts:RequestInit)=>Response.json(responses.shift()));
    vi.stubGlobal("fetch",calls);
    const e=events();await prepare(await jobs(1),new AbortController().signal,e);
    expect(calls.mock.calls.map(([p])=>p.split("/").pop())).toEqual(["supplier-invoice-draft","supplier-crm-search","existing-records","import-payment-hints"]);
    const [first,...others]=calls.mock.calls;
    expect(first[1].headers).toEqual({"X-Epoch-AI-Authorization":"confirmed"});
    expect(await ((first[1].body as FormData).get("file") as File).text()).toBe("%PDF-0");
    expect(others.every(([,o])=>typeof o.body==="string"&&!o.body.includes("%PDF"))).toBe(true);
    expect(e.complete).toHaveBeenCalledTimes(1);
  });
  it("rejects oversized and repeated selections before requests",async()=>{
    const q=await jobs(6),f=vi.fn();vi.stubGlobal("fetch",f);
    for(const j of [q,[q[0],q[0]],[]])await expect(prepare(j,new AbortController().signal,events())).rejects.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
  it("pauses on throttling without retransmitting or starting another invoice",async()=>{
    const f=vi.fn(async()=>new Response(null,{status:429,headers:{"Retry-After":"73"}}));
    vi.stubGlobal("fetch",f);
    await expect(prepare(await jobs(2),new AbortController().signal,events())).rejects.toMatchObject({seconds:73});
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("keeps an extraction on lookup failure and halts on authorization loss",async()=>{
    const e=events(),f=vi.fn().mockResolvedValueOnce(Response.json(ai)).mockResolvedValueOnce(new Response(null,{status:403}));
    vi.stubGlobal("fetch",f);
    await expect(prepare(await jobs(2),new AbortController().signal,e)).rejects.toThrow(/Access/);
    expect(e.extracted).toHaveBeenCalledTimes(1);expect(e.complete).not.toHaveBeenCalled();expect(f).toHaveBeenCalledTimes(2);
  });
  it("discards late completions after stop",async()=>{
    const ctrl=new AbortController(),e=events();
    vi.stubGlobal("fetch",async()=>{ctrl.abort();return Response.json(ai)});
    await expect(prepare(await jobs(1),ctrl.signal,e)).rejects.toThrow();
    expect(e.extracted).not.toHaveBeenCalled();expect(e.complete).not.toHaveBeenCalled();
  });
  it("does not retransmit an edited draft or invent a missing reference",async()=>{
    const f=vi.fn(async()=>Response.json(crm));vi.stubGlobal("fetch",f);
    const [j]=await jobs(1);j.saved={...sample,draft:{...data,invoiceNumber:""}};
    await prepare([j],new AbortController().signal,events());
    expect(f).toHaveBeenCalledTimes(1);expect(f).toHaveBeenCalledWith(expect.stringContaining("supplier-crm-search"),expect.anything());
  });
  it("rejects mismatched and malformed internal responses",async()=>{
    for(const payload of [{...crm,supplierName:"Wrong"},{...crm,automaticAction:true},{}]){
      vi.stubGlobal("fetch",async()=>Response.json(payload));
      await expect(inspectDraft(data,"a".repeat(64),new AbortController().signal)).rejects.toThrow();
    }
  });
  it("holds conflicting totals across distinct originals",async()=>{
    const q=await jobs(2);q[0].saved=sample;q[1].saved={...sample,draft:{...data,invoiceTotal:"120"}};
    for(const j of q)expect(proposal(j,q,new Map(),"Demo")?.state).toBe("held");
  });
  it("holds a shared line across otherwise unrelated references",async()=>{
    const q=await jobs(2);q[0].saved=sample;q[1].saved={...sample,draft:{...data,invoiceNumber:"XYZ"}};
    const c:Checks={bank:{available:true,limited:false,automaticAction:false,entityScopeVerified:false,hints:[{key:"abc",date:"2026-11-02",reasons:["name","amount"]}]}};
    expect(proposal(q[0],q,new Map(q.map(j=>[j.item.key,c])),"Demo")?.next).toMatch(/Shared/);
  });
  it("keeps invoice month separate from a movement next month",()=>{
    expect(movementHints(input,[row]).hints[0].date).toBe("2026-11-02");
    expect(input.invoiceDate).toBe("2026-10-31");
  });
  it("rejects weak, linked, ignored, refund, partial and wrong currency evidence",()=>{
    for(const other of [{reference:null,description:null},{matchedBankTransactionId:"id"},{matchStatus:"IGNORED"},{direction:"IN"},{amount:50},{currency:"USD"},{transactionDate:new Date("2021-10-20")}]){
      expect(movementHints(input,[{...row,...other}]).hints).toEqual([]);
    }
  });
  it("does not search proformas or malformed dates or amounts",()=>{
    for(const change of [{documentType:"PROFORMA"},{documentType:"CREDIT_NOTE"},{invoiceDate:"2026-02-31"},{invoiceTotal:"1.001"},{invoiceTotal:"0.00"}])
      expect(paymentInput.safeParse({...data,...change}).success).toBe(false);
  });
});
