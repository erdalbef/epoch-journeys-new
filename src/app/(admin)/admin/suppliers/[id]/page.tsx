import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { notFound } from "next/navigation";
import {
  Church,
  FileText,
  Pencil,
  Star,
  Users,
} from "lucide-react";

import { db } from "@/lib/db";
import SupplierWorkspace from "@/components/admin/suppliers/SupplierWorkspace";
import DeleteSupplierButton from "@/components/admin/suppliers/DeleteSupplierButton";
import HotelReceivedOffers from "@/components/admin/epoch-ai/HotelReceivedOffers";
import HotelCrmResearch from "@/components/admin/suppliers/HotelCrmResearch";
import HotelGroupAssignment from "@/components/admin/suppliers/HotelGroupAssignment";
import OfferDeadlines from "@/components/admin/epoch-ai/OfferDeadlines";
import OfferReminderButton from "@/components/admin/epoch-ai/OfferReminderButton";
import { deadlineReminderToday, HOTEL_REMINDER_EVENT } from "@/lib/epoch-ai/hotelDeadlineReminders";
import { hotelOfferDeadlines } from "@/lib/epoch-ai/hotelOfferDeadlines";
import { contactEmail, hotelInquirySubject } from "@/lib/epoch-ai/hotelProcurement";
import { currentHotelOfferFilter, hotelOfferSourceOrder, verifiedHotelOfferTerms } from "@/lib/epoch-ai/hotelOfferWorkflow";
import { hotelOfferFields, hotelOfferPolicyFields, manualHotelOfferStay } from "@/lib/epoch-ai/receivedHotelOffer";

const offerPolicySelect = {
  id: true, version: true, sourceDate: true, reviewedTerms: true, reviewStatus: true, acceptanceStatus: true,
  events: {where: {eventType: HOTEL_REMINDER_EVENT}, orderBy: [{createdAt: "desc"}, {id: "desc"}],
    take: 1, select: {newStatus: true}},
} satisfies Prisma.SupplierCommercialEvidenceSelect;

type Props = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{tab?: string | string[]}>;
};

function date(
  value: Date | null,
) {
  return value
    ? new Intl.DateTimeFormat(
        "en-GB",
        {
          day: "2-digit",
          month: "short",
          year: "numeric",
        },
      ).format(value)
    : "—";
}

function decimalToNumber(
  value:
    | {
        toString(): string;
      }
    | null,
) {
  return value === null
    ? null
    : Number(
        value.toString(),
      );
}

export default async function SupplierDetailPage({
  params,
  searchParams,
}: Props) {
  const {
    id,
  } = await params;
  const {tab} = await searchParams;
  const initialPanel = tab === "services" || tab === "rates" || tab === "policies" || tab === "contracts" ? tab : "contacts";

  const supplier =
    await db.supplier.findUnique({
      where: {
        id,
      },

      include: {
        contacts: {
          orderBy: [
            {
              isPrimary:
                "desc",
            },
            {
              firstName:
                "asc",
            },
          ],
        },

        services: {
          orderBy: [
            {
              isActive:
                "desc",
            },
            {
              name:
                "asc",
            },
          ],
        },

        rates: {
          orderBy: [
            {
              validFrom:
                "desc",
            },
            {
              name:
                "asc",
            },
          ],

          include: {
            service: {
              select: {
                id:
                  true,

                name:
                  true,

                type:
                  true,
              },
            },
          },
        },

        contracts: {
          orderBy: [
            {
              version:
                "desc",
            },
            {
              validTo:
                "desc",
            },
            {
              title:
                "asc",
            },
          ],

          include: {
            paymentSchedule: {
              include: {
                supplierPayablePayments: {
                  select: { amount: true },
                },
              },
              orderBy: [
                {
                  dueDate:
                    "asc",
                },
                {
                  sortOrder:
                    "asc",
                },
              ],
            },
          },
        },

        massArrangements:
          {
            take:
              8,

            orderBy: [
              {
                massDate:
                  "desc",
              },
              {
                createdAt:
                  "desc",
              },
            ],
          },
      },
    });

  if (!supplier) {
    notFound();
  }

  const [offerInquiries, manualHotelOffers] = supplier.type === "HOTEL" ? await Promise.all([db.hotelInquiry.findMany({
    where: { supplierId: supplier.id, receivedOffers: { some: {} } },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: { id: true, destination: true, checkIn: true, checkOut: true, rooms: true, recipient: true, subject: true,
      tour: { select: { title: true } },
      receivedOffers: {where: currentHotelOfferFilter, orderBy: hotelOfferSourceOrder, take: 1, select: offerPolicySelect} },
  }), db.supplierCommercialEvidence.findMany({
    where: { supplierId: supplier.id, manualHotelTourId: { not: null } },
    orderBy: hotelOfferSourceOrder,
    distinct: ["manualHotelTourId", "manualHotelStayKey"],
    take: 25,
    select: { ...offerPolicySelect, manualHotelTourId: true, manualHotelStayKey: true, manualHotelTour: { select: { title: true } } },
  })]) : [[], []];

  const manualOffersWithStay = manualHotelOffers.flatMap(offer => {
    if (!offer.manualHotelTourId || !offer.manualHotelStayKey) return [];
    try {
      const result = manualHotelOfferStay.safeParse(JSON.parse(offer.manualHotelStayKey));
      return result.success ? [{...offer, manualHotelTourId: offer.manualHotelTourId,
        manualHotelStayKey: offer.manualHotelStayKey, stay: result.data}] : [];
    } catch { return []; }
  });
  const policyOffers = [
    ...offerInquiries.map(inquiry => ({
      offer: inquiry.receivedOffers[0], city: inquiry.destination, title: inquiry.tour.title,
      checkIn: inquiry.checkIn, checkOut: inquiry.checkOut, sourceAnchor: `received-offer-${inquiry.id}`,
    })),
    ...manualOffersWithStay.map(offer => ({
      offer, city: offer.stay[0], title: offer.manualHotelTour?.title,
      checkIn: offer.stay[1], checkOut: offer.stay[2], sourceAnchor: `received-offer-${offer.id}`,
    })),
  ].flatMap(({offer, ...stay}) => {
    if (!offer) return [];
    const terms = verifiedHotelOfferTerms(offer);
    return terms && hotelOfferPolicyFields.some(field => terms[field]) ? [{...stay, offer, terms}] : [];
  }).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const policiesHref = `/admin/suppliers/${encodeURIComponent(supplier.id)}?tab=policies#supplier-workspace`;
  const today = deadlineReminderToday();
  const policies = <div className="space-y-4 text-sm">
    {(supplier.paymentTerms || supplier.cancellationTerms) && <section className="space-y-2">
      <h3 className="font-semibold">Supplier policies</h3>
      {supplier.paymentTerms && <TextBlock title="Payment terms" value={supplier.paymentTerms}/>}
      {supplier.cancellationTerms && <TextBlock title="Cancellation terms" value={supplier.cancellationTerms}/>}
    </section>}
    {policyOffers.map(({offer, title, city, checkIn, checkOut, sourceAnchor, terms}) => <section
      key={offer.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
      <h3 className="font-semibold">{[title, city].filter(Boolean).join(" · ")}</h3>
      <p className="text-slate-600">{checkIn} to {checkOut} · Offer version {offer.version}</p>
      {hotelOfferPolicyFields.map(field => terms[field] &&
        <TextBlock key={field} title={hotelOfferFields[field]} value={terms[field]}/>)}
      <OfferDeadlines offer={{reviewedTerms: terms, sourceDate: offer.sourceDate?.toISOString() ?? "",
        stay: {checkIn, checkOut}, acceptanceStatus: offer.acceptanceStatus}}/>
      {(offer.events[0]?.newStatus === "ENABLED" ||
        hotelOfferDeadlines(terms, offer.sourceDate?.toISOString().slice(0, 10) ?? "", checkIn)
          .some(deadline => deadline.date >= today && (deadline.kind !== "expiry" || offer.acceptanceStatus !== "RECORDED_ACCEPTED")))
        && <OfferReminderButton offerId={offer.id} enabled={offer.events[0]?.newStatus === "ENABLED"}/>}
      <a href={`#${sourceAnchor}`} className="font-semibold text-blue-800 underline">Go to received offer</a>
    </section>)}
    {!supplier.paymentTerms && !supplier.cancellationTerms && !policyOffers.length ?
      <p className="text-slate-600">No supplier policies or reviewed offer terms recorded yet.</p> : null}
  </div>;
  const serialized = {
    id:
      supplier.id,

    contacts:
      supplier.contacts,

    services:
      supplier.services,

    rates:
      supplier.rates.map(
        (
          rate,
        ) => ({
          ...rate,

          amount:
            Number(
              rate.amount,
            ),

          taxRate:
            decimalToNumber(
              rate.taxRate,
            ),

          dinnerAmount:
            decimalToNumber(
              rate.dinnerAmount,
            ),

          cityTaxAmount:
            decimalToNumber(
              rate.cityTaxAmount,
            ),

          porterageAmount:
            decimalToNumber(
              rate.porterageAmount,
            ),

          beveragePackageAmount:
            decimalToNumber(
              rate.beveragePackageAmount,
            ),

          singleSupplement:
            decimalToNumber(
              rate.singleSupplement,
            ),

          tripleReduction:
            decimalToNumber(
              rate.tripleReduction,
            ),

          childRate:
            decimalToNumber(
              rate.childRate,
            ),

          extraBedRate:
            decimalToNumber(
              rate.extraBedRate,
            ),

          depositAmount:
            decimalToNumber(
              rate.depositAmount,
            ),

          depositPercent:
            decimalToNumber(
              rate.depositPercent,
            ),
        }),
      ),

    contracts:
      supplier.contracts.map(
        (
          contract,
        ) => ({
          ...contract,

          depositAmount:
            decimalToNumber(
              contract.depositAmount,
            ),

          depositPercent:
            decimalToNumber(
              contract.depositPercent,
            ),

          paymentSchedule:
            contract.paymentSchedule.map(
              (
                payment,
              ) => ({
                ...payment,

                amount:
                  decimalToNumber(
                    payment.amount,
                  ),

                percent:
                  decimalToNumber(
                    payment.percent,
                  ),

                paidAmount: payment.supplierPayablePayments.reduce(
                  (sum, linkedPayment) => sum + Number(linkedPayment.amount),
                  0,
                ),
                supplierPayablePayments: undefined,
              }),
            ),
        }),
      ),
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6 lg:p-8">
      <section className="rounded-3xl bg-[#001F3F] p-6 text-white shadow-sm sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
                {supplier.type.replaceAll(
                  "_",
                  " ",
                )}
              </span>

              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
                {
                  supplier.status
                }
              </span>

              {supplier.preferred && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-3 py-1 text-xs font-semibold text-amber-100">
                  <Star className="h-3.5 w-3.5 fill-current" />
                  Preferred
                </span>
              )}
            </div>

            <h1 className="mt-4 text-3xl font-bold">
              {
                supplier.name
              }
            </h1>

            <p className="mt-2 text-sm text-slate-300">
              {[
                supplier.city,
                supplier.country,
              ]
                .filter(
                  Boolean,
                )
                .join(
                  ", ",
                ) ||
                "Location not entered"}

              {supplier.code
                ? ` · ${supplier.code}`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {supplier.type ===
              "CHURCH_SHRINE" && (
              <Link
                href={`/admin/mass-arrangements/new?supplierId=${supplier.id}`}
                className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-[#001F3F]"
              >
                <Church className="h-4 w-4" />
                Arrange Mass
              </Link>
            )}

            <Link
              href={`/admin/suppliers/${supplier.id}/edit`}
              className="inline-flex items-center gap-2 rounded-xl bg-[#8B0000] px-4 py-2.5 text-sm font-semibold text-white"
            >
              <Pencil className="h-4 w-4" />
              Edit Supplier
            </Link>
            <DeleteSupplierButton id={supplier.id} name={supplier.name} />
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={
            Users
          }
          label="Contacts"
          value={
            supplier.contacts.length
          }
        />

        <Metric
          icon={
            FileText
          }
          label="Services"
          value={
            supplier.services.length
          }
        />

        <Metric
          icon={
            FileText
          }
          label="Contracted rates"
          value={
            supplier.rates.length
          }
        />

        <Metric
          icon={
            FileText
          }
          label="Contracts"
          value={
            supplier.contracts.length
          }
        />
      </div>

      {supplier.type === "HOTEL" && (
        <HotelGroupAssignment
          key={supplier.id}
          supplierId={supplier.id}
        />
      )}

      {supplier.type === "HOTEL" ? <HotelCrmResearch hotel={{
        id: supplier.id, name: supplier.name, city: supplier.city, country: supplier.country,
        email: supplier.email, phone: supplier.phone, website: supplier.website,
        address: supplier.address, postalCode: supplier.postalCode, notes: supplier.notes,
        contactEmails: supplier.contacts.map(contact => contact.email),
      }} /> : null}

      <section className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold text-slate-950">
            CRM overview
          </h2>

          <div className="mt-4 divide-y divide-slate-100 text-sm">
            <Row
              label="Legal name"
              value={
                supplier.legalName ||
                "—"
              }
            />

            <Row
              label="Email"
              value={
                supplier.email ||
                "—"
              }
            />

            <Row
              label="Phone"
              value={
                supplier.phone ||
                "—"
              }
            />

            <Row
              label="Emergency"
              value={
                supplier.emergencyPhone ||
                "—"
              }
            />

            <Row
              label="Website"
              value={
                supplier.website ||
                "—"
              }
            />

            <Row
              label="Address"
              value={
                [
                  supplier.address,
                  supplier.postalCode,
                  supplier.city,
                  supplier.country,
                ]
                  .filter(
                    Boolean,
                  )
                  .join(
                    ", ",
                  ) ||
                "—"
              }
            />

            <Row
              label="Currency"
              value={
                supplier.defaultCurrency
              }
            />

            <Row
              label="Tax number"
              value={
                supplier.taxNumber ||
                "—"
              }
            />

            <Row
              label="Rating"
              value={
                supplier.rating
                  ? `${supplier.rating}/5`
                  : "—"
              }
            />
          </div>

          {supplier.notes && (
            <div className="mt-6 border-t border-slate-100 pt-5 text-sm">
              <TextBlock title="Internal notes" value={supplier.notes}/>
            </div>
          )}
        </div>

        <SupplierWorkspace
          key={initialPanel}
          initialPanel={initialPanel}
          policies={policies}
          supplier={
            serialized
          }
        />
      </section>

      {(offerInquiries.length > 0 || manualOffersWithStay.length > 0) && <section className="space-y-3 rounded-2xl border bg-white p-5">
        <h2 id="hotel-received-offers" className="scroll-mt-24 text-lg font-semibold">Received hotel offers</h2>
        {manualOffersWithStay.map(({ id: offerId, manualHotelTourId, manualHotelStayKey, manualHotelTour, stay }) => {
          const [city, checkIn, checkOut] = stay;
          return <div key={`${manualHotelTourId}:${manualHotelStayKey}`} id={`received-offer-${offerId}`} className="scroll-mt-28 space-y-1 text-sm">
            <p className="font-medium">{manualHotelTour?.title} · {city}</p>
            <p>{checkIn} to {checkOut} · Manually sent request</p>
            <HotelReceivedOffers policiesHref={policiesHref} manual={{ tourId: manualHotelTourId, supplierId: supplier.id, stayKey: manualHotelStayKey }}
              suggestedSender={contactEmail(supplier)}
              suggestedSubject={hotelInquirySubject({ checkIn, checkOut })} />
          </div>;
        })}
        {offerInquiries.map(inquiry => <div key={inquiry.id} id={`received-offer-${inquiry.id}`} className="scroll-mt-28 space-y-1 text-sm">
          <p className="font-medium">{inquiry.tour.title} · {inquiry.destination}</p>
          <p>{inquiry.checkIn} to {inquiry.checkOut} · {inquiry.rooms} rooms</p>
          <HotelReceivedOffers inquiryId={inquiry.id} policiesHref={policiesHref}
            suggestedSender={inquiry.recipient} suggestedSubject={inquiry.subject} />
        </div>)}
      </section>}

      {supplier
        .massArrangements
        .length >
        0 && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="font-bold text-slate-950">
                Recent Mass
                arrangements
              </h2>

              <p className="text-sm text-slate-500">
                Pilgrimage
                services linked
                to this church
                or shrine.
              </p>
            </div>

            <Link
              href="/admin/mass-arrangements"
              className="text-sm font-semibold text-[#001F3F]"
            >
              View all
            </Link>
          </div>

          <div className="divide-y divide-slate-100">
            {supplier.massArrangements.map(
              (
                item,
              ) => (
                <div
                  key={
                    item.id
                  }
                  className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto]"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {
                        item.churchName
                      }
                    </p>

                    <p className="text-sm text-slate-500">
                      {date(
                        item.massDate,
                      )}

                      {item.massTime
                        ? ` · ${item.massTime}`
                        : ""}

                      {item.language
                        ? ` · ${item.language}`
                        : ""}
                    </p>
                  </div>

                  <span className="h-fit rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                    {
                      item.status
                    }
                  </span>
                </div>
              ),
            )}
          </div>
        </section>
      )}
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon:
    typeof Users;
  label:
    string;
  value:
    number;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <span className="rounded-xl bg-slate-100 p-2 text-[#001F3F]">
        <Icon className="h-4 w-4" />
      </span>

      <div>
        <p className="text-xs text-slate-500">
          {label}
        </p>

        <p className="text-xl font-bold text-slate-950">
          {value}
        </p>
      </div>
    </div>
  );
}

function Row({
  label,
  value,
}: {
  label:
    string;
  value:
    string;
}) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3 py-3">
      <span className="text-slate-500">
        {label}
      </span>

      <span className="font-medium text-slate-900">
        {value}
      </span>
    </div>
  );
}

function TextBlock({
  title,
  value,
}: {
  title:
    string;
  value:
    string;
}) {
  return (
    <div>
      <p className="font-semibold text-slate-800">
        {title}
      </p>

      <p className="mt-1 whitespace-pre-wrap text-slate-600">
        {value}
      </p>
    </div>
  );
}
