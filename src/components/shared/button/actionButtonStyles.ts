// Semantic action styles. Styling only: never grants authorization.
export type ActionButtonIntent = "review" | "confirm" | "attention" | "danger" | "secondary";

const base = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-200 disabled:text-slate-600 dark:focus-visible:outline-white";

const variants: Record<ActionButtonIntent, string> = {
  review: "border-blue-700 bg-blue-700 text-white hover:bg-blue-800",
  confirm: "border-green-700 bg-green-700 text-white hover:bg-green-800",
  attention: "border-amber-800 bg-amber-800 text-white hover:bg-amber-900",
  danger: "border-red-700 bg-red-700 text-white hover:bg-red-800",
  secondary: "border-slate-300 bg-white text-slate-800 hover:bg-slate-100",
};

export function actionButtonTone(intent: ActionButtonIntent): string {
  return variants[intent];
}

export function actionButtonClass(intent: ActionButtonIntent): string {
  return `${base} ${variants[intent]}`;
}
