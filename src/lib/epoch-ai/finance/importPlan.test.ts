import { describe,expect,it } from "vitest";
import { totals,planItem,planRequest,scope,independent } from "./importPlan";

const line=planItem.parse({supplierName:"Example",invoiceNumber:"FT 1024",supplierId:"s",supplierRecord:"Example",
  invoiceDate:"2026-10-31",invoiceTotal:"1000.10",documentType:"FINAL_INVOICE",currency:"EUR",path:"P1.pdf",
  source:"demo.zip",sha256:"a".repeat(64),bytes:100,bankDate:"2026-11-02",bankKey:"b".repeat(64)});
const other={...line,sha256:"e".repeat(64),invoiceNumber:"A2",bankKey:"f".repeat(64)};
describe("filing plan rules",()=>{
  it("keeps face values separate by currency with exact cents",()=>{
    expect(totals([line,{...other,invoiceTotal:"0.20"},{...line,currency:"USD",invoiceTotal:"1"}])).toBe("EUR 1,000.30 · USD 1.00");
  });
  it("does not equate invoice and payment months",()=>expect(line.invoiceDate.slice(0,7)).not.toBe(line.bankDate.slice(0,7)));
  it("blocks shared lines, fingerprints and disguised references",()=>{
    for(const change of [{bankKey:line.bankKey},{sha256:line.sha256},{invoiceNumber:"ft-1024"}])
      expect(independent([line,{...other,...change}])).toBe(false);
    expect(independent([line,other])).toBe(true);
  });
  it("rejects a proforma, malformed dates, zero, hidden controls and excess precision",()=>{
    for(const change of [{documentType:"PROFORMA"},{invoiceDate:"2026-04-31"},{invoiceTotal:"0.00"},{invoiceTotal:"9.997"},{path:"a\u202e.pdf"}])
      expect(planItem.safeParse({...line,...change}).success).toBe(false);
  });
  it("does not accept a financial action or a bare confirmation",()=>{
    const req={scope,intent:"review",company:"Example",items:[line]};
    for(const change of [{pay:true},{intent:"approve-plan",confirmed:true},{scope:"FILE"},{items:Array(6).fill(line)}])
      expect(planRequest.safeParse({...req,...change}).success).toBe(false);
  });
});
