import JSZip from "jszip";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {POST} from "@/app/api/admin/epoch-ai/supplier-registration/route";
import {supplierCommand} from "./supplierRegistration";
const m=vi.hoisted(()=>({
  category:{findUnique:vi.fn(),create:vi.fn()},supplier:{findMany:vi.fn(),create:vi.fn()},
  session:vi.fn(),access:vi.fn(),rate:vi.fn(),transaction:vi.fn(),fetch:vi.fn(),
}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:m.rate}));
vi.mock("@/lib/db",()=>({db:{supplier:m.supplier,supplierCategory:m.category,$transaction:m.transaction}}));
const origin="https://example.invalid";
const url=origin+"/api/admin/epoch-ai/supplier-registration";
const note="Add supplier Avila Spaces in Lisbon for registered office and mail handling.";
const proposal={decision:"single",name:"Avila Spaces",type:"OTHER",city:"Lisbon",country:"Portugal",purpose:"ADMINISTRATION",
  category:"Office services",services:[{type:"OTHER",name:"Registered office"},{type:"OTHER",name:"Mail handling"}],citations:[]};
const crm={name:"Ávila Spaces",id:"id1",type:"OTHER",city:"Lisbon",country:"Portugal",status:"INACTIVE"};
const answer=(patch:Record<string,unknown>={})=>m.fetch.mockResolvedValueOnce(Response.json({status:"completed",
  output:[{type:"message",content:[{type:"output_text",text:JSON.stringify({...proposal,...patch})}]}]}));
const web=()=>m.fetch.mockResolvedValueOnce(Response.json({web:{results:[{title:"<b>Avila Spaces</b>",url:"https://office.example/en",description:note}]}}));
function send(body=note,mode="private",file?:File,extra:Record<string,string>={},from=origin){
  const form=new FormData();
  for(const [k,v] of Object.entries({mode,body,confirmation:"PREPARE_SUPPLIER_ONLY",...extra}))form.set(k,v);
  if(file)form.set("file",file);
  return POST(new Request(url,{method:"POST",body:form,headers:{origin:from}}));
}
function json(data:unknown){
  return POST(new Request(url,{method:"POST",body:JSON.stringify(data),headers:{origin,"Content-Type":"application/json"}}));
}
beforeEach(()=>{
  vi.resetAllMocks();vi.stubGlobal("fetch",m.fetch);
  vi.stubEnv("NEXTAUTH_SECRET","fixture");vi.stubEnv("OPENAI_API_KEY","fixture");vi.stubEnv("BRAVE_SEARCH_API_KEY","fixture");
  m.access.mockResolvedValue(null);m.session.mockResolvedValue({user:{id:"actor"}});
  m.rate.mockReturnValue({allowed:true});m.supplier.findMany.mockResolvedValue([]);
  m.category.findUnique.mockResolvedValue(null);m.category.create.mockResolvedValue({id:"category"});
  m.supplier.create.mockResolvedValue(crm);m.transaction.mockImplementation(fn=>fn({supplier:m.supplier,supplierCategory:m.category}));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it.each([note,"Please register a new supplier: Pacific Sound for audio equipment","Add Acme to Supplier CRM","Create this supplier from the attachment"])("routes explicit requests: %s",v=>{
  expect(supplierCommand(v)).toBe(true);
});
it.each(["List suppliers","Can we add a new supplier?","Add a hotel night","Review supplier rates"])("leaves chat questions alone: %s",v=>{expect(supplierCommand(v)).toBe(false);});
it("turns a note into one signed proposal with two services, with no writes until approval",async()=>{
  answer();
  const r=await send(),p=await r.json();
  expect(r.status).toBe(200);
  expect(p.draft).toMatchObject({source:"AI_TEXT",services:proposal.services,category:"Office services"});
  expect(p.token).toHaveLength(64);expect(m.transaction).not.toHaveBeenCalled();
  expect(m.fetch).toHaveBeenCalledTimes(1);expect(m.fetch.mock.calls[0][0]).toContain("api.openai.com");
  expect(JSON.parse(m.fetch.mock.calls[0][1].body).store).toBe(false);
  const approved={action:"approve",approval:"REGISTER_INACTIVE_SUPPLIER",draft:p.draft,token:p.token,expires:p.expires,approveCategory:true};
  expect((await json({...approved,approveCategory:false})).status).toBe(400);
  expect((await json({...approved,draft:{...p.draft,name:"Changed"}})).status).toBe(409);
  expect(m.transaction).not.toHaveBeenCalled();
  expect((await json(approved)).status).toBe(201);
  const data=m.supplier.create.mock.calls[0][0].data;
  expect(data.status).toBe("INACTIVE");
  expect(data.services.create).toEqual(proposal.services.map(s=>({...s,isActive:false})));
  expect(data.registration.create.source).toBe("AI_TEXT");
  expect(JSON.stringify(data)).not.toContain(note);
  expect(m.supplier.findMany).toHaveBeenCalledTimes(2);
});
it("checks an exact public name in CRM before paid research",async()=>{
  m.supplier.findMany.mockResolvedValue([crm]);
  const p=await (await send("Avila Spaces","public")).json();
  expect(p.matches[0].id).toBe("id1");expect(p.token).toBeUndefined();expect(m.fetch).not.toHaveBeenCalled();
});
it("uses only cited search results and reuses an existing category",async()=>{
  web();answer({citations:[1]});m.category.findUnique.mockResolvedValue({id:"existing",name:"Office Services"});
  const p=await (await send("Avila Spaces, Lisbon","public")).json();
  expect(p.references).toEqual([{title:"Avila Spaces",url:"https://office.example/en"}]);
  expect(p.draft).toMatchObject({categoryId:"existing",source:"AI_RESEARCH"});
  expect(m.supplier.findMany).toHaveBeenCalledTimes(2);expect(m.transaction).not.toHaveBeenCalled();
});
it("rejects a different business even when its name appears in a search result",async()=>{
  web();answer({citations:[1]});expect((await send("Another Business","public")).status).toBe(400);
});
it("blocks fabricated references",async()=>{web();answer({citations:[8]});expect((await send("Avila Spaces","public")).status).toBe(400);});
it("does not send emails or attachments to public search",async()=>{
  expect((await send("me@example.org","public")).status).toBe(400);
  expect((await send("Avila Spaces","public",new File(["private"],"private.pdf"))).status).toBe(400);
  expect(m.fetch).not.toHaveBeenCalled();
});
it("blocks ambiguous suppliers, empty services and names outside the text",async()=>{
  for(const patch of [{decision:"ambiguous"},{decision:"missing_name"},{services:[]},{name:"Not the supplier"},{status:"ACTIVE"},{services:[proposal.services[0],proposal.services[0]]}]){
    answer(patch);expect((await send()).status).toBe(400);
  }
  expect(m.transaction).not.toHaveBeenCalled();
});
it("uses a PDF as private input only and keeps the original filename out of the request",async()=>{
  answer();const p=await (await send("","private",new File(["%PDF-1.4 test"],"private123.pdf"))).json();
  expect(p.draft.source).toBe("AI_DOCUMENT");expect(m.fetch.mock.calls[0][1].body).toContain("input_file");
  expect(m.fetch.mock.calls[0][1].body).not.toContain("private123");
});
it("extracts an actual DOCX XML part before AI analysis",async()=>{
  const zip=new JSZip();zip.file("word/document.xml","<w:document><w:p><w:t>"+note+"</w:t></w:p></w:document>");
  const file=new File([await zip.generateAsync({type:"arraybuffer"})],"office.docx");
  answer();const p=await (await send("","private",file)).json();
  expect(p.draft.source).toBe("AI_DOCUMENT");expect(m.fetch.mock.calls[0][1].body).toContain(note);
});
it("does not create a second supplier on a match or a concurrent insertion",async()=>{
  answer();m.supplier.findMany.mockResolvedValueOnce([crm]);
  const first=await (await send()).json();expect(first.token).toBeUndefined();expect(first.matches).toHaveLength(1);
  answer();const p=await (await send()).json();m.supplier.findMany.mockResolvedValueOnce([crm]);
  const r=await json({action:"approve",approval:"REGISTER_INACTIVE_SUPPLIER",draft:p.draft,token:p.token,expires:p.expires,approveCategory:true});
  expect(r.status).toBe(409);expect(m.supplier.create).not.toHaveBeenCalled();expect(m.category.create).not.toHaveBeenCalled();
});
it("checks admin access, origin, confirmation, rate limits and file content before analysis",async()=>{
  m.access.mockResolvedValueOnce(new Response(null,{status:403}));expect((await send()).status).toBe(403);
  expect((await send(note,"private",undefined,{},"https://wrong.invalid")).status).toBe(403);
  expect((await send(note,"private",undefined,{confirmation:""})).status).toBe(400);
  m.rate.mockReturnValueOnce({allowed:false});expect((await send()).status).toBe(429);
  expect((await send("","private",new File(["invalid"],"file.pdf"))).status).toBe(400);
  expect(m.fetch).not.toHaveBeenCalled();expect(m.transaction).not.toHaveBeenCalled();
});
it("refuses model output for the wrong scope and forged AI source",async()=>{
  answer();expect((await send(note,"private",undefined,{hotelOnly:"1"})).status).toBe(400);
  answer();const p=await (await send()).json();
  expect((await json({action:"review",draft:p.draft})).status).toBe(400);
});
it("never leaks provider errors or issues approval after a failed request",async()=>{
  m.fetch.mockRejectedValueOnce(new Error("provider error private details"));
  const r=await send();expect(r.status).toBe(502);expect(await r.text()).not.toContain("private details");expect(m.transaction).not.toHaveBeenCalled();
});
