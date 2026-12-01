import { z } from "zod";
import { hotelOfferAmountPattern, normalizeHotelOfferAmount } from "./hotelOfferMoney";

const positiveMoney = z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0);
const optionalMoney = z.union([z.literal(""), positiveMoney]);
export const dinnerRoomTypes = ["single", "doubleTwin", "triple"] as const;
export const dinnerRoomLabels = {single: "Single", doubleTwin: "Double/Twin", triple: "Triple"} as const;

export const hotelDinnerChoices = z.object({
  roomRates: z.object({single: optionalMoney, doubleTwin: optionalMoney, triple: optionalMoney}).strict(),
  choices: z.array(z.object({label: z.string().trim().min(1).max(70), amount: positiveMoney}).strict()).max(2),
}).strict().refine(({ choices }) => new Set(choices.map(choice => choice.label.toLowerCase())).size === choices.length);

export const approveHotelDinnerChoices = z.object({
  confirmation: z.literal("APPROVE_HOTEL_DINNER_CHOICES"),
  revision: z.string().min(1).max(200),
  dinnerChoices: hotelDinnerChoices,
}).strict();

export type HotelDinnerChoices = z.infer<typeof hotelDinnerChoices>;

export function suggestHotelDinnerChoices(
  terms: {halfBoard: string; beverages?: string; single: string; doubleTwin: string; triple: string},
  currency: string, unit: string,
): HotelDinnerChoices {
  const roomRates: HotelDinnerChoices["roomRates"] = {single: "", doubleTwin: "", triple: ""};
  if (!/^[A-Z]{3}$/.test(currency)) return {roomRates, choices: []};

  const price = `(${hotelOfferAmountPattern})`;
  const menu = new RegExp(String.raw`\b([23])\s*[-–]?\s*course\s+dinner\s+(?:(?:from the group menu\s+)?(?:at|is)\s+)?${price}\s*${currency}\b`, "gi");
  const choices = new Map<string, {label: string; amount: string}>();
  // Reviewed legacy offers occasionally stored a menu under Dinner beverages.
  for (const source of [terms.halfBoard, terms.beverages ?? ""]) {
    for (const [, courses, writtenAmount] of source.matchAll(menu)) {
      const label = courses === "3" ? "Three-course dinner" : "Two-course dinner";
      const amount = normalizeHotelOfferAmount(writtenAmount);
      if (!amount || (choices.has(label) && choices.get(label)?.amount !== amount)) return {roomRates, choices: []};
      choices.set(label, {label, amount});
    }
  }
  if (unit === "PER_ROOM_PER_NIGHT") {
    const room = new RegExp(`\\b${price}\\s*${currency}\\s+per\\s+(?:(?:single|double(?:[ /-]twin)?|twin|triple)\\s+)?room\\s+with\\s+dinner\\b`, "gi");
    for (const type of dinnerRoomTypes) {
      const matches = [...terms[type].matchAll(room)];
      if (matches.length === 1) roomRates[type] = normalizeHotelOfferAmount(matches[0][1]);
    }
  }
  return {roomRates, choices: [...choices.values()]};
}
