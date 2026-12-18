import SupplierLegalEntityDraftPanel from "./SupplierLegalEntityDraftPanel";
import type { buildSupplierLegalEntityReview } from "@/lib/epoch-ai/finance/supplierLegalEntityReview";

type Review = ReturnType<typeof buildSupplierLegalEntityReview>;
const fields: Record<string, string> = {
  legalName: "Legal company name", taxNumber: "VAT / tax number",
  address: "Document address", postalCode: "Document postal code",
};

export default function SupplierLegalEntityReviewPanel({ review, source, limited, supplierId, contractId }: {
  review: Review; source: string; limited: boolean; supplierId: string; contractId: string;
}) {
  return (
    <section className="space-y-3 rounded-md border border-blue-200 bg-white p-3" aria-label="Supplier legal entity review">
      <h5 className="font-semibold">Supplier Legal Entity Review</h5>
      <p role="status" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
        Evidence review. Draft registration and linking require an authorized release and explicit approval; verification remains locked.
      </p>
      <p className="text-sm"><strong>Possible role:</strong>{" "}
        {review.suggestedRole === "INVOICING" ? "Invoicing entity"
          : review.suggestedRole === "CONTRACTING" ? "Contracting entity" : "Not established"} — unverified.
      </p>
      <p className="text-xs text-slate-600">
        Source: {source}. Document classification suggests the review context, not the legal relationship.
        Contracting, invoicing and payment beneficiary must each be verified separately.
      </p>
      {limited && <p className="text-sm text-amber-800">Extraction is limited. Review the complete original document manually.</p>}
      {review.candidates.length === 0 ? <p className="text-sm text-slate-600">No supported legal identity or address candidates extracted.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b"><th scope="col" className="p-2">Evidence field</th><th scope="col" className="p-2">Extracted candidate</th></tr></thead>
            <tbody>{review.candidates.map(candidate => (
              <tr key={candidate.candidateIndex} className="border-b align-top">
                <th scope="row" className="p-2 font-medium">{review.suggestedRole === "INVOICING" && candidate.field === "address" ? "Document address (possible invoice address)" : fields[candidate.field]}</th>
                <td className="p-2 break-words">
                  <p>{candidate.value}</p>
                  <p className="text-xs text-slate-600">Extracted text line: {candidate.sourceLine}</p>
                  <p className="text-xs text-amber-800">{candidate.attribution === "SUPPLIER_LABEL"
                    ? "Supplier-labelled; ownership not verified." : "Unassigned; may belong to another party."}</p>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-amber-800">
        Document addresses and postal codes may be invoicing or registered-office addresses, not the hotel's location.
        Do not combine candidates into one company without reviewing their attribution.
      </p>
      <SupplierLegalEntityDraftPanel supplierId={supplierId} contractId={contractId} disabled={limited || !review.suggestedRole} />
      <p className="text-xs text-slate-600">
        Property, commercial group, contracts and payables are unchanged.
        The evidence review itself does not create or verify an entity. Any saved pilot registration and role remain draft only. Payment beneficiary remains unverified.
      </p>
    </section>
  );
}
