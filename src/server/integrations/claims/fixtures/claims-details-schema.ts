// From ../claims-processing-system/src/server/annuity/directory.ts: how the Claims System checks our
// answer to a policy lookup. Only the schema is copied.
import { z } from "zod";

export const detailsSchema = z.object({
  policyId: z.uuid(),
  policyholder: z.object({ id: z.uuid(), fullName: z.string().min(1), dateOfBirth: z.iso.date() }),
  // It also sends a phone number, which we have no use for and so do not keep.
  beneficiaries: z.array(z.object({ id: z.uuid(), fullName: z.string().min(1), relationship: z.string().nullish() })),
});
