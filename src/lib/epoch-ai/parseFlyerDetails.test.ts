import { describe, expect, it } from "vitest";
import { parseFlyerDetails } from "./parseFlyerDetails";

describe("pasted Glory Tours flyer details", () => {
  it("fills the flyer fields from the short reservations and payments format", () => {
    const result = parseFlyerDetails(`**FOR MORE INFORMATION AND RESERVATIONS PLEASE CALL:**

**Jamie Example (555) 010 1234 Email : jamie@example.org Glory Tours: 555-010-4400**

**SPIRITUAL DIRECTOR: FR. EXAMPLE**

Terms of payment

Deposit.   $500
2nd $1500 - 3/30
3rd $2000- 5/15
Bal $2889-7/02
Single $2,100 extra
Discount $200 till Feb 25`);

    expect(result.fields).toEqual({
      groupLeader: "Jamie Example",
      groupLeaderContact: "(555) 010 1234 Email: jamie@example.org Glory Tours: 555-010-4400",
      priest: "FR. EXAMPLE",
      deposit: "Deposit $500",
      paymentSchedule: "2nd payment $1,500 – March 30\n3rd payment $2,000 – May 15\nBalance $2,889 – July 2",
      singleSupplement: "$2,100",
      earlyDiscount: "Early registration discount $200 through Feb 25",
    });
    expect(result.paymentTotal).toBe("$6,889");
    expect(result.missingDateYear).toBe(true);
    expect(result.skipped).toEqual([]);
  });

  it("uses an explicit price and keeps payment dates with a year", () => {
    const result = parseFlyerDetails(`Tour price: $6,999 per pilgrim
Group leader: Alex Example | Email: alex@example.org
Deposit: $500.50
2nd payment $100 due 3/30/2027
Balance $6,398.50 – 7/02/2027`);
    expect(result.fields.price).toBe("$6,999 per pilgrim");
    expect(result.fields.groupLeader).toBe("Alex Example");
    expect(result.fields.deposit).toBe("Deposit $500.50");
    expect(result.fields.paymentSchedule).toBe("2nd payment $100 – March 30, 2027\nBalance $6,398.50 – July 2, 2027");
    expect(result.paymentTotal).toBe("$6,999");
    expect(result.missingDateYear).toBe(false);
  });

  it("reports conflicting payment lines for review and avoids a guessed price", () => {
    const result = parseFlyerDetails("Deposit: $500\n2nd $1500\n2nd $1800\nBalance amount pending");
    expect(result.fields.paymentSchedule).toBe("2nd payment $1,500");
    expect(result.fields.price).toBeUndefined();
    expect(result.skipped).toEqual(["2nd $1800", "Balance amount pending"]);
  });
});
