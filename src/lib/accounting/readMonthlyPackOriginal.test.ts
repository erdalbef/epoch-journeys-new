import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
const mocked=vi.hoisted(()=>({get:vi.fn()}));
vi.mock("@vercel/blob",()=>({get:mocked.get}));
import {readMonthlyPackOriginal} from "./readMonthlyPackOriginal";
const p=(locator:string)=>({kind:"proof" as const,label:"test",filename:"test.pdf",locator});
const locator="https://mock.private.blob.vercel-storage.com/accounting/2026/03/test.pdf";
const bytes=Buffer.from("%PDF-1.4\noriginal");
beforeEach(()=>vi.resetAllMocks());
afterEach(()=>vi.unstubAllGlobals());
function original(url=locator,size=bytes.length){return {statusCode:200,blob:{url,size},stream:new Blob([bytes]).stream()};}
describe("bounded accountant original reads",()=>{
 it("reads exact private bytes without cache and rejects a wrong storage identity",async()=>{
  mocked.get.mockResolvedValueOnce(original());expect(Buffer.from(await readMonthlyPackOriginal(p(locator)))).toEqual(bytes);
  expect(mocked.get.mock.calls[0][1]).toMatchObject({access:"private",useCache:false});
  mocked.get.mockResolvedValueOnce(original("https://different.private.blob.vercel-storage.com/x"));await expect(readMonthlyPackOriginal(p(locator))).rejects.toThrow();
 });
 it("blocks arbitrary network destinations and signed query strings before storage access",async()=>{
   const f=vi.fn();vi.stubGlobal("fetch",f);
   for(const u of ["https://evil.example/file","https://mock.private.blob.vercel-storage.com/x?token=abc","http://mock.private.blob.vercel-storage.com/x","https://mock.private.blob.vercel-storage.com.evil.example/x","/uploads/../private.txt"])await expect(readMonthlyPackOriginal(p(u))).rejects.toThrow();
   expect(mocked.get).not.toHaveBeenCalled();expect(f).not.toHaveBeenCalled();
 });
 it("rejects oversized or inconsistent metadata without exporting file bytes",async()=>{
   mocked.get.mockResolvedValueOnce(original(locator,9*1024*1024));await expect(readMonthlyPackOriginal(p(locator))).rejects.toThrow();
   mocked.get.mockResolvedValueOnce(original(locator,bytes.length+1));await expect(readMonthlyPackOriginal(p(locator))).rejects.toThrow();
 });
});
