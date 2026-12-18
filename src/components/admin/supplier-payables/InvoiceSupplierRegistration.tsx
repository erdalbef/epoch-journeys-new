"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useState } from "react";

const fieldClass = "block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";

export type RegisteredInvoiceSupplier = {
  id: string;
  name: string;
  legalName: string | null;
  preferred: boolean;
  country: string | null;
  city: string | null;
  defaultCurrency: string;
  services: Array<{
    id: string;
    name: string;
    type: string;
    country: string | null;
    city: string | null;
    description: string | null;
    notes: string | null;
  }>;
};

export default function InvoiceSupplierRegistration({
  suggestedName,
  suggestedService,
  defaultCategory,
  defaultCurrency,
  categories,
  onRegistered,
  onBusy,
  onRefresh,
}: {
  suggestedName: string;
  suggestedService: string | null;
  defaultCategory: string;
  defaultCurrency: string;
  categories: readonly (readonly [string, string])[];
  onRegistered: (supplier: RegisteredInvoiceSupplier, form: HTMLFormElement | null) => void;
  onBusy: (busy: boolean) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [supplierName, setSupplierName] = useState(suggestedName);
  const [serviceName, setServiceName] = useState(suggestedService?.slice(0, 150) ?? "");
  const [serviceType, setServiceType] = useState(defaultCategory);
  const [currency, setCurrency] = useState(defaultCurrency);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function register(form: HTMLFormElement | null) {
    if (submitting) return;
    setError("");
    if (!supplierName.trim() || !serviceName.trim() || !serviceType || !/^[A-Z]{3}$/.test(currency.trim())) {
      setError("Enter the supplier name, service name, category and three-letter currency.");
      return;
    }

    setSubmitting(true);
    onBusy(true);
    try {
      const response = await fetch("/api/admin/epoch-ai/finance/supplier-invoice-draft/supplier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: true, supplierName, serviceName, serviceType, currency }),
      });
      const data = await response.json().catch(() => null) as {
        supplier?: RegisteredInvoiceSupplier;
        supplierExists?: boolean;
        error?: string;
        message?: string;
      } | null;
      if (!response.ok || !data?.supplier?.services.length) {
        if (data?.supplierExists) onRefresh();
        throw new Error(data?.error || data?.message || "Could not create the supplier and service.");
      }
      onRegistered(data.supplier, form);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not create the supplier and service.");
    } finally {
      setSubmitting(false);
      onBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p>No active supplier matches the name on this invoice.</p>
      {!open ? (
        <div className="flex flex-wrap gap-3">
          <button type="button" className={actionButtonClass("review")} onClick={() => setOpen(true)}>
            Set up supplier and service
          </button>
          <button type="button" className={actionButtonClass("review")} onClick={onRefresh}>
            Refresh supplier choices
          </button>
        </div>
      ) : (
        <fieldset disabled={submitting} className="space-y-3">
          <legend className="font-semibold text-slate-900">Review supplier and service</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span>Supplier name</span>
              <input className={fieldClass} value={supplierName} maxLength={200}
                onChange={(event) => setSupplierName(event.target.value)} />
            </label>
            <label className="space-y-1">
              <span>Service name</span>
              <input className={fieldClass} value={serviceName} maxLength={150}
                onChange={(event) => setServiceName(event.target.value)} />
            </label>
            <label className="space-y-1">
              <span>Service category</span>
              <select className={fieldClass} value={serviceType} onChange={(event) => setServiceType(event.target.value)}>
                <option value="">Select category</option>
                {categories.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span>Default currency</span>
              <input className={fieldClass} value={currency} maxLength={3}
                onChange={(event) => setCurrency(event.target.value.toUpperCase())} />
            </label>
          </div>
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-3">
            <button type="button" className={actionButtonClass("confirm")}
              onClick={(event) => void register(event.currentTarget.form)}>
              {submitting ? "Saving supplier and service…" : "Create supplier and service"}
            </button>
            <button type="button" className={actionButtonClass("secondary")} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </fieldset>
      )}
    </div>
  );
}
