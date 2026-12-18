import { describe, it, expect } from "vitest";
import { bankZipManifestSuggestions, bankZipProposedFields, eligibleBankMovementCandidates, suggestedMonthFromFilename } from "./bankZipInputSuggestions";
import type { PreviewRow } from "@/lib/epoch-ai/finance/importPreview";
const candidate: PreviewRow = {source:"test.zip",path:"Bank-2026-03-Movements.csv",bytes:10,proofCode:"",kind:"Spreadsheet / register",sha256:"a".repeat(64),status:"ready"};
const month = {path:candidate.path,sha256:candidate.sha256,month:"2026-03",count:10,creditCents:4026000,debitCents:1930896,calculatedOpeningCents:100000,calculatedClosingCents:2195104};
describe("Bank ZIP suggestions (never approval)",()=>{
  it("suggests March balances from exact manifest path, SHA and reconciled cents",()=>{
    expect(bankZipManifestSuggestions([{month}], [candidate])).toEqual([{entryPath:candidate.path,month:"2026-03",openingBalance:"1000.00",closingBalance:"21951.04"}]);
    expect(bankZipManifestSuggestions([{months:[month]}], [candidate])).toHaveLength(1);
  });
  it("ignores missing/mismatched paths, hashes, incorrect month and inconsistent arithmetic",()=>{
    for(const row of [{...month,path:"other.csv"},{...month,sha256:"b".repeat(64)},{...month,month:"2026-04"},{...month,calculatedClosingCents:1},{...month,count:501}]) expect(bankZipManifestSuggestions([{month:row}],[candidate])).toEqual([]);
  });
  it("rejects conflicting manifest suggestions",()=>{
    expect(bankZipManifestSuggestions([{month},{month:{...month,calculatedOpeningCents:0,calculatedClosingCents:2095104}}],[candidate])).toEqual([]);
  });
  it("suggests a filename month but never infers a balance without manifest",()=>{
    expect(suggestedMonthFromFilename("nested/Bank-2026-03.csv")).toBe("2026-03");
    expect(suggestedMonthFromFilename("2026-03 to 2026-04.csv")).toBe("");
    expect(bankZipProposedFields(candidate.path,[],"")).toEqual({month:"2026-03",openingBalance:"",closingBalance:"",fromManifest:false});
  });
  it("never attaches another period's suggested balances to fixed monthly account view",()=>{
    const suggestions=bankZipManifestSuggestions([{month}],[candidate]);
    expect(bankZipProposedFields(candidate.path,suggestions,"2026-04")).toEqual({month:"2026-04",openingBalance:"",closingBalance:"",fromManifest:false});
  });
  it("excludes duplicate, unsupported and oversized entries",()=>{
    expect(eligibleBankMovementCandidates([candidate,{...candidate,status:"duplicate"},{...candidate,bytes:100},{...candidate,path:"manifest.json"}],50)).toEqual([candidate]);
  });
});
