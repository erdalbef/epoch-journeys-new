import {afterEach,expect,it,vi} from "vitest";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import {offerBundle} from "./offerBundle";
import {extract,reviewExtraction} from "./supplierImportServer";
import {checkOfferFiles,MB} from "./offerFiles";
import {empty,validateImport,type Draft} from "./supplierDocumentImport";
import {checkedStaging,issueStage,readStaging} from "./offerStaging";
import {post} from "@/components/admin/epoch-ai/offerUpload";

const storage=vi.hoisted(()=>({get:vi.fn(),del:vi.fn(),token:vi.fn(),put:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@vercel/blob",()=>({get:storage.get,del:storage.del}));
vi.mock("@vercel/blob/client",()=>({generateClientTokenFromReadWriteToken:storage.token,put:storage.put}));
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetAllMocks();});
const sample:Draft={...empty,subject:"Group stay",supplierName:"Example Hotel",service:"One night",kind:"OFFER",
  cancellation:"Free reduction 50%, then 25%, then 15%. No shows 100%.",doubleTwin:"EUR 180 per room [E]",
  start:"2027-09-03",end:"2027-09-04",received:"2026-12-26",payments:[]};
const a=new File(["%PDF-1.4 Terms"],"conditions.pdf");
const b=new File(["%PDF-1.4 Contract"],"contract.pdf");
function form(files:File[],email="Twin EUR 180"){
  const f=new FormData();f.set("body",email);
  files.forEach(x=>f.append("file",x));return f;
}
async function archive(names:string[]){
  const zip=new JSZip();
  for(const n of names)zip.file(n,"%PDF-1.4 "+n);
  return new File([await zip.generateAsync({type:"arraybuffer"})],"files.zip");
}
it("combines email and PDFs in one analysis without storing a CRM record",async()=>{
  const data=await offerBundle(form([a,b]),"actor");
  const ai=vi.fn().mockResolvedValue(Response.json({output_text:JSON.stringify(sample)}));
  vi.stubEnv("OPENAI_API_KEY","mock");vi.stubGlobal("fetch",ai);
  expect((await extract(data)).draft.doubleTwin).toContain("180");
  expect(ai).toHaveBeenCalledOnce();
  const payload=JSON.parse(ai.mock.calls[0][1].body);
  expect(payload.store).toBe(false);
  expect(payload.input[0].content.map((c:{type:string})=>c.type)).toEqual(["input_text","input_file","input_file"]);
  expect(payload.input[0].content[0].text).toContain("Twin EUR");
  expect(data.file).toBeNull();
});
it("leaves a malformed payment schedule out and preserves cancellation and rates",()=>{
  const payments=[50,100,25].map(p=>({kind:"OTHER",amount:"",date:"",wording:"Reduction",percent:String(p)}));
  const r=reviewExtraction({...sample,payments});
  expect(r.draft).toEqual(sample);
  expect(r.issues.join()).toContain("Payment");
});
it("retains terms when a relative deadline was returned as a date",()=>{
  const r=reviewExtraction({...sample,cancellationDate:"45 days prior"});
  expect(r.draft).toEqual(sample);expect(r.issues.length).toBe(1);
});
it("does not promote a conditions-only hotel document to a priced offer",()=>{
  expect(validateImport({...sample,doubleTwin:""},true,{tourId:"a",stay:["Helsinki",sample.start,sample.end]})).toMatch(/rate email/);
});
it("does not accept invented actions",()=>expect(()=>reviewExtraction({...sample,accept:true})).toThrow());
it("links ordered source IDs to review but deduplicates reordered documents",async()=>{
  const one=await offerBundle(form([a,b]),"admin");
  const two=await offerBundle(form([b,a]),"admin");
  expect(one.fingerprint).toBe(two.fingerprint);
  expect(one.reviewId).not.toBe(two.reviewId);
});
it("allows the same conditions with a revised pricing email",async()=>{
  const first=await offerBundle(form([a]),"admin");
  expect((await offerBundle(form([a],"Revised rate"),"admin")).fingerprint).not.toBe(first.fingerprint);
});
it("retains every supplied document byte after approval",async()=>{
  const saved=await offerBundle(form([a,b]),"admin",true);
  const zip=await JSZip.loadAsync(await saved.file!.arrayBuffer());
  expect(Object.keys(zip.files)).toHaveLength(2);
  for(const f of [a,b])expect(await zip.file(f.name)!.async("string")).toBe(await f.text());
});
it("opens normal ZIPs without using filesystem paths",async()=>{
  const r=await offerBundle(form([await archive(["prices/offer.pdf","terms.pdf"])]),"admin");
  expect(r.manifest.map(m=>m.name)).toEqual(["offer.pdf","terms.pdf"]);
});
it.each(["rates.exe","nested.zip","../terms.pdf","bad.cmd","aux.pdf","bad%pdf","wrong.docx"])("rejects %s",async name=>{
  const zip=await archive([name]);await expect(offerBundle(form([zip]),"a")).rejects.toThrow();
});
it("rejects duplicate content under two filenames",async()=>{
  await expect(offerBundle(form([a,new File([a],"other.pdf")]),"a")).rejects.toThrow(/twice/);
});
it("applies a limit before expanding archives",async()=>{
  await expect(offerBundle(form([await archive(Array.from({length:11},(_,i)=>i+".pdf"))]),"a")).rejects.toThrow();
});
it("reads plain email without routing metadata",async()=>{
  const eml=new File(["From: hotel@example.org\r\nReceived: private\r\nSubject: Rates\r\n\r\nEUR 140"],"rates.eml");
  const data=await offerBundle(form([eml]),"a");
  expect(data.attachments[0].content).toContain("140");
  expect(data.attachments[0].content).not.toContain("private");
});
it("never silently ignores attachments inside an EML",async()=>{
  const eml=new File(["Subject: Test\nContent-Type: multipart/mixed\n\nfile"],"rates.eml");
  await expect(offerBundle(form([eml]),"a")).rejects.toThrow(/paste/);
});
it("reads spreadsheet rates",async()=>{
  const book=new ExcelJS.Workbook();book.addWorksheet("Rates").addRow(["Twin",180]);
  const sheet=new File([new Uint8Array(await book.xlsx.writeBuffer())],"rates.xlsx");
  const data=await offerBundle(form([sheet]),"a");
  expect(data.attachments[0].content).toContain("180");
});
it("reads Word rates",async()=>{
  const z=new JSZip();
  z.file("[Content_Types].xml","<Types/>");
  z.file("word/document.xml",'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>EUR 120</w:t></w:r></w:p></w:body></w:document>');
  const word=new File([await z.generateAsync({type:"arraybuffer"})],"rates.docx");
  expect((await offerBundle(form([word]),"a")).attachments[0].content).toContain("EUR 120");
});
it("enforces individual and aggregate sizes",()=>{
  const f=(n:number,i=0)=>({name:i+".pdf",size:n*MB});
  expect(checkOfferFiles([f(20)])).toBe("");
  expect(checkOfferFiles([f(21)])).toContain("20");
  expect(checkOfferFiles([f(20),f(20,1),f(11,2)])).toContain("50");
});
it("scopes temporary files to the uploader",async()=>{
  const {path}=await issueStage("first",32);
  const receipt=JSON.stringify([{name:"a.pdf",path,size:32,key:"0".repeat(64),iv:"0".repeat(24)}]);
  expect(()=>checkedStaging("someone-else",receipt)).toThrow();
  expect(()=>checkedStaging("first",receipt.replace(".bin","/other.bin"))).toThrow();
});
it("transfers a 5 MB attachment through encrypted private staging with mocked storage",async()=>{
  const file=new File(["%PDF-1.4",new Uint8Array(5*MB)],"large.pdf");
  storage.token.mockResolvedValue("temporary");
  storage.put.mockImplementation(async(path:string,blob:Blob,options:{access:string})=>{
    expect(options.access).toBe("private");expect(blob.size).toBe(file.size+16);
    expect(await blob.slice(0,5).text()).not.toBe("%PDF-");
    storage.get.mockResolvedValue({statusCode:200,stream:blob.stream(),blob:{size:blob.size,pathname:path}});
    return {pathname:path};
  });
  vi.stubGlobal("fetch",vi.fn(async(_url:string,{body:f}:{body:FormData})=>{
    if(f.get("action")==="stage")return Response.json(await issueStage("admin",Number(f.get("size"))));
    const [read]=await readStaging("admin",String(f.get("staged")));
    expect(Buffer.from(await read.arrayBuffer()).equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
    return Response.json({ok:true});
  }));
  expect(await post("inspect",{},[file])).toEqual({ok:true});
  expect(storage.del).toHaveBeenCalledOnce();
});
