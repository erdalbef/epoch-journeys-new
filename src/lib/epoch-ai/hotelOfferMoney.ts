// Match the entire written amount before normalizing it, so malformed
// grouping cannot accidentally turn a suffix of a price into the rate.
export const hotelOfferAmountPattern = String.raw`\d+(?:[., \u00a0\u202f]\d+)*`;

export function normalizeHotelOfferAmount(value: string): string {
  const plain = /^\d+(?:[.,]\d{1,2})?$/.test(value);
  const grouped = /^(\d{1,3})([., ])\d{3}(?:\2\d{3})*(?:([.,])\d{1,2})?$/
    .exec(value.replace(/[\u00a0\u202f]/g, " "));
  let amount = "";
  if (plain) {
    amount = value.replace(",", ".");
  } else if (grouped && grouped[2] !== grouped[3]) {
    amount = value.replace(/[\u00a0\u202f]/g, " ").split(grouped[2]).join("").replace(",", ".");
  }
  return /^\d{1,9}(?:\.\d{1,2})?$/.test(amount) && Number(amount) > 0 ? amount : "";
}
