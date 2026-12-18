// Deliberate build-time lock. Do not enable until the migration, storage
// version integrity, authorization, and the approval UI have been reviewed.
// Do not replace this with an environment-variable or browser-controlled gate.
export function supplierAmendmentWritesEnabled(): boolean {
  return false;
}
