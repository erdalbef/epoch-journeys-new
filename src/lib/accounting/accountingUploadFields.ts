export const documentTypes = [
  {
    value:
      "EXPENSE_RECEIPT",
    label: "Expense Receipt",
  },
  {
    value:
      "EXPENSE_INVOICE",
    label: "Expense Invoice",
  },
  {
    value:
      "SUPPLIER_INVOICE",
    label: "Supplier Invoice",
  },
  {
    value:
      "SUPPLIER_CREDIT_NOTE",
    label: "Supplier Credit Note",
  },
  {
    value:
      "SUPPLIER_PAYMENT_PROOF",
    label: "Supplier Payment Proof",
  },
  {
    value:
      "CUSTOMER_PAYMENT_PROOF",
    label: "Customer Payment Proof",
  },
  {
    value:
      "CUSTOMER_REFUND_PROOF",
    label: "Customer Refund Proof",
  },
  {
    value:
      "BANK_TRANSFER_PROOF",
    label: "Bank Transfer Proof",
  },
  {
    value:
      "TAX_DOCUMENT",
    label: "Tax Document",
  },
  {
    value:
      "CONTRACT",
    label: "Contract",
  },
  {
    value:
      "AGREEMENT",
    label: "Agreement",
  },
  {
    value:
      "CREDIT_NOTE",
    label: "Credit Note",
  },
  {
    value:
      "INVOICE",
    label: "Invoice",
  },
  {
    value:
      "OTHER",
    label: "Other",
  },
] as const;

export const subcategories = [
  // 01 - Bank Statements
  "Bank Statement",

  // 02 - Sales / Income
  "Customer Advances",
  "Customer Payments",
  "Credit Notes",
  "Other Income",

  // 03 - Expenses / Purchases
  "Hotels / Accommodation",
  "Transport / Transfers",
  "Restaurants / Meals",
  "Tour Guides",
  "Excursions",
  "Entrance Fees",
  "Flights",
  "Insurance",
  "Other Supplier Invoice / Receipt",

  // 04 - Cash
  "Cash Receipt",
  "Cash Payment",

  // 05 - Employees / Accountable Persons
  "Employee Travel Expense",
  "Employee-Paid Company Expense",
  "Expense Report / Settlement",
  "Employee Reimbursement Supporting Document",

  // 06 - Owner / Personal Payments
  "Owner-Paid Company Expense",
  "Owner Funds Provided",
  "Owner Reimbursement",

  // 07 - Other Documents
  "Contracts & Agreements",
  "Insurance Document",
  "Loan / Financing",
  "Tax / VAT Document",
  "Legal / Corporate Document",
  "Licence / Registration",
  "Accountant Correspondence",
  "Official Correspondence",
  "Other Accounting Document",

  // 08 - Trip / Group Documentation
  "Tour Itinerary",
  "Tour Proposal / Confirmation",
  "Booking Confirmation",
  "Hotel Confirmation",
  "Transportation Confirmation",
  "Guide / Excursion Confirmation",
  "Restaurant / Meal Confirmation",
  "Entrance / Ticket Confirmation",
  "Voucher",
  "Rooming List",
  "Passport List",
  "Passenger List",
  "Mass / Church Confirmation",
  "Flight / Travel Confirmation",
  "Group Correspondence",
  "Other Trip / Group Supporting Document",

  "Other",
] as const;
