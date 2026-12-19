import { createHash, randomUUID } from "node:crypto";
import { can } from "@/domain/auth/permissions";
import { todayInLagos } from "@/domain/calendar";
import { FILE_EXTENSIONS, MAX_DOCUMENT_BYTES, sniffMimeType } from "@/domain/documents/file-type";
import { isLive } from "@/domain/policy/status";
import { checkToOpen, graceAfterRejection } from "@/domain/proof-of-life/schedule";
import { assertAuthenticated, assertPermission, type CurrentUser } from "../auth/guards";
import type { DocumentStorage } from "../documents/document-storage";
import { AppError, forbidden, notFound, validationError } from "../errors";
import type { Repositories, UnitOfWork } from "../repositories";
import type { EvidenceType } from "../repositories/document-repository";
import type { ProofOfLifeRecord, ProofOfLifeStatus } from "../repositories/proof-of-life-repository";
import { abandon, formatDay, orElse, ownerUserId, policiesByStatus } from "./batch";

export const SIGNED_URL_SECONDS = 60;

export interface EvidenceInput {
  type: EvidenceType;
  bytes: Uint8Array;
}

export interface ReviewItem {
  check: ProofOfLifeRecord;
  policyNumber: string;
  policySuspended: boolean;
  customerName: string;
  dateOfBirth: string;
  /** The newest file sent in for this check. */
  document: { id: string; type: string } | null;
}

export interface ProofOfLifeService {
  /** Opens the checks falling due in the next 30 days and tells the customers. Idempotent. */
  openDueChecks(): Promise<number>;
  /** A second message when the due date arrives unanswered. Sent once per check. */
  sendReminders(): Promise<number>;
  /** Suspends income where the grace period has ended without evidence. */
  suspendOverdue(): Promise<number>;
  submit(actor: CurrentUser | null, checkId: string, evidence: EvidenceInput): Promise<void>;
  /** Evidence waiting for a decision, longest waiting first. */
  reviewQueue(actor: CurrentUser | null): Promise<ReviewItem[]>;
  approve(actor: CurrentUser | null, checkId: string): Promise<void>;
  reject(actor: CurrentUser | null, checkId: string, reason: string): Promise<void>;
  /** A link to one file that stops working after 60 seconds. For its owner, or staff (audited). */
  documentUrl(actor: CurrentUser | null, documentId: string): Promise<string>;
}

/** States in which the customer still has something to send. */
const AWAITING_EVIDENCE: ProofOfLifeStatus[] = ["DUE", "REJECTED", "MISSED"];

export function createProofOfLifeService(deps: {
  uow: UnitOfWork;
  clock: () => Date;
  storage: DocumentStorage;
}): ProofOfLifeService {
  /** Loads a submitted check for a decision. Nobody decides on their own policy. */
  async function reviewable(repos: Repositories, reviewer: CurrentUser, checkId: string) {
    const check = await repos.proofOfLife.findById(checkId);
    const policy = check && (await repos.policies.findById(check.policyId));
    if (!check || !policy) throw notFound("Check");
    const userId = await ownerUserId(repos, policy);
    if (userId === reviewer.id) throw forbidden();
    if (!isLive(policy.status)) throw new AppError("INVALID_STATE", "This policy has ended.");
    if (check.status !== "SUBMITTED") {
      throw new AppError("INVALID_STATE", "This check is not waiting for a review. It may already have been decided.");
    }
    return { check, policy, userId };
  }

  return {
    async openDueChecks() {
      const today = todayInLagos(deps.clock());
      let opened = 0;
      for await (const policy of policiesByStatus(deps.uow, "PAYOUT_ACTIVE")) {
        opened += await deps.uow(async (repos) => {
          const checks = await repos.proofOfLife.listByPolicy(policy.id);
          const approvedOn = checks
            .filter((c) => c.status === "APPROVED" && c.submittedAt)
            .map((c) => todayInLagos(c.submittedAt!))
            .sort();
          const next = checkToOpen({
            firstPaymentDate: policy.payoutStartDate,
            today,
            lastCheckDueDate: checks[0]?.dueDate ?? null,
            lastSatisfiedOn: approvedOn.at(-1) ?? null,
          });
          if (!next || !(await repos.proofOfLife.open({ policyId: policy.id, ...next }))) return 0;
          await repos.audit.append({
            actorId: null,
            actorRole: null,
            action: "proof_of_life.opened",
            entityType: "policy",
            entityId: policy.id,
            metadata: { ...next },
          });
          await repos.notifications.create({
            userId: await ownerUserId(repos, policy),
            type: "proof_of_life.due",
            title: "Proof of life needed",
            body: `To keep your income from policy ${policy.policyNumber} flowing, please upload a selfie or an ID document by ${formatDay(next.dueDate)}. You can do it on your policy page.`,
          });
          return 1;
        });
      }
      return opened;
    },

    async sendReminders() {
      const now = deps.clock();
      const due = await deps.uow((r) => r.proofOfLife.listNeedingReminder(todayInLagos(now)));
      let sent = 0;
      for (const check of due) {
        sent += await deps.uow(async (repos) => {
          const policy = await repos.policies.findById(check.policyId);
          if (policy?.status !== "PAYOUT_ACTIVE") return 0;
          await repos.notifications.create({
            userId: await ownerUserId(repos, policy),
            type: "proof_of_life.overdue",
            title: "Your proof of life is due",
            body: `Please upload it by ${formatDay(check.graceEndsOn)}. After that we will have to pause your income from policy ${policy.policyNumber} until we receive it.`,
          });
          await repos.proofOfLife.markReminded(check.id, now);
          return 1;
        });
      }
      return sent;
    },

    async suspendOverdue() {
      const today = todayInLagos(deps.clock());
      const overdue = await deps.uow((r) => r.proofOfLife.listPastGrace(today));
      let suspended = 0;
      for (const { id, policyId, dueDate, graceEndsOn } of overdue) {
        suspended += await orElse(deps.uow, 0, async (repos) => {
          const policy = await repos.policies.findById(policyId);
          if (policy?.status !== "PAYOUT_ACTIVE") return 0;
          // Compare-and-set: evidence that arrived a moment ago wins.
          if (!(await repos.proofOfLife.change({ id, from: ["DUE", "REJECTED"], to: "MISSED" }))) return 0;
          const changed = await repos.policies.changeStatus({
            id: policy.id,
            expectedVersion: policy.version,
            from: "PAYOUT_ACTIVE",
            to: "PAYOUT_SUSPENDED",
            reason: `Proof of life due ${dueDate} was not received`,
            actorId: null,
          });
          if (!changed) return abandon("the policy changed meanwhile; the next run looks again");
          await repos.audit.append({
            actorId: null,
            actorRole: null,
            action: "policy.payouts_suspended",
            entityType: "policy",
            entityId: policy.id,
            metadata: { from: "PAYOUT_ACTIVE", to: "PAYOUT_SUSPENDED", checkId: id, dueDate, graceEndsOn },
          });
          await repos.notifications.create({
            userId: await ownerUserId(repos, policy),
            type: "payout.suspended",
            title: "Your income is paused",
            body: `We did not receive your proof of life for policy ${policy.policyNumber}. Upload it on your policy page: once approved, payments restart and we pay every month you missed.`,
          });
          return 1;
        });
      }
      return suspended;
    },

    async submit(actorInput, checkId, { type, bytes }) {
      const actor = assertPermission(actorInput, "proof-of-life:submit:own");
      const { check, policy } = await deps.uow(async (repos) => {
        const check = await repos.proofOfLife.findById(checkId);
        const policy = check && (await repos.policies.findById(check.policyId));
        if (!check || !policy || actor.customerId === null || policy.customerId !== actor.customerId) {
          throw notFound("Check");
        }
        return { check, policy };
      });
      if (policy.status !== "PAYOUT_ACTIVE" && policy.status !== "PAYOUT_SUSPENDED") {
        throw new AppError("INVALID_STATE", "This policy does not need a proof of life.");
      }
      if (!AWAITING_EVIDENCE.includes(check.status)) {
        throw new AppError("INVALID_STATE", "We already have your evidence for this check.");
      }

      const invalid = (message: string) => validationError("Please choose another file.", { file: [message] });
      if (bytes.length === 0) throw invalid("Choose a file to upload.");
      if (bytes.length > MAX_DOCUMENT_BYTES) throw invalid("The file must be 4 MB or smaller.");
      const mimeType = sniffMimeType(bytes);
      if (!mimeType) throw invalid("Upload a JPEG or PNG photo, or a PDF.");

      // The key is ours: nothing from the uploaded file's name is used. Storage is not part of the
      // database transaction, so the file goes first and is removed again if saving fails.
      const storageKey = `proof-of-life/${check.id}/${randomUUID()}.${FILE_EXTENSIONS[mimeType]}`;
      await deps.storage.put(storageKey, bytes, mimeType);
      try {
        await deps.uow(async (repos) => {
          const accepted = await repos.proofOfLife.change({
            id: check.id,
            from: AWAITING_EVIDENCE,
            to: "SUBMITTED",
            submittedAt: deps.clock(),
          });
          if (!accepted) throw new AppError("CONFLICT", "We already have your evidence for this check.");
          await repos.documents.create({
            customerId: policy.customerId,
            policyId: policy.id,
            proofOfLifeCheckId: check.id,
            type,
            storageKey,
            mimeType,
            sizeBytes: bytes.length,
            sha256: createHash("sha256").update(bytes).digest("hex"),
            uploadedById: actor.id,
          });
          await repos.audit.append({
            actorId: actor.id,
            actorRole: actor.role,
            action: "proof_of_life.submitted",
            entityType: "proof_of_life_check",
            entityId: check.id,
            metadata: { policyId: policy.id, dueDate: check.dueDate, documentType: type },
          });
        });
      } catch (e) {
        await deps.storage.remove(storageKey).catch((err) => console.error("could not remove orphaned file", err));
        throw e;
      }
    },

    async reviewQueue(actorInput) {
      assertPermission(actorInput, "proof-of-life:review");
      return deps.uow(async (repos) => {
        const items: ReviewItem[] = [];
        for (const check of await repos.proofOfLife.listSubmitted(50)) {
          const policy = await repos.policies.findById(check.policyId);
          const customer = policy && (await repos.customers.findById(policy.customerId));
          if (!policy || !customer) continue;
          const [newest] = await repos.documents.listByCheck(check.id);
          items.push({
            check,
            policyNumber: policy.policyNumber,
            policySuspended: policy.status === "PAYOUT_SUSPENDED",
            customerName: customer.fullName,
            dateOfBirth: customer.dateOfBirth,
            document: newest ? { id: newest.id, type: newest.type } : null,
          });
        }
        return items;
      });
    },

    async approve(actorInput, checkId) {
      const actor = assertPermission(actorInput, "proof-of-life:review");
      await deps.uow(async (repos) => {
        const { check, policy, userId } = await reviewable(repos, actor, checkId);
        const decided = await repos.proofOfLife.change({
          id: check.id,
          from: ["SUBMITTED"],
          to: "APPROVED",
          review: { reviewedById: actor.id, reviewedAt: deps.clock(), reviewNote: null },
        });
        if (!decided) throw new AppError("CONFLICT", "Someone else has just decided this check.");
        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "proof_of_life.approved",
          entityType: "proof_of_life_check",
          entityId: check.id,
          metadata: { policyId: policy.id, dueDate: check.dueDate },
        });

        // Only the newest check lifts a suspension: old evidence says nothing about a later missed one.
        const [newest] = await repos.proofOfLife.listByPolicy(policy.id);
        const resumes = policy.status === "PAYOUT_SUSPENDED" && newest.id === check.id;
        if (resumes) {
          const changed = await repos.policies.changeStatus({
            id: policy.id,
            expectedVersion: policy.version,
            from: "PAYOUT_SUSPENDED",
            to: "PAYOUT_ACTIVE",
            reason: "Proof of life approved",
            actorId: actor.id,
          });
          if (!changed) throw new AppError("CONFLICT", "This policy was just updated. Please try again.");
          await repos.audit.append({
            actorId: actor.id,
            actorRole: actor.role,
            action: "policy.payouts_resumed",
            entityType: "policy",
            entityId: policy.id,
            metadata: { from: "PAYOUT_SUSPENDED", to: "PAYOUT_ACTIVE", checkId: check.id },
          });
        }
        await repos.notifications.create({
          userId,
          type: "proof_of_life.approved",
          title: "Proof of life approved",
          body: resumes
            ? `Thank you. Your income from policy ${policy.policyNumber} is active again, and the months you missed will be paid in the next payment run.`
            : `Thank you. We have accepted your proof of life for policy ${policy.policyNumber}.`,
        });
      });
    },

    async reject(actorInput, checkId, reasonInput) {
      const actor = assertPermission(actorInput, "proof-of-life:review");
      const reason = reasonInput.trim();
      if (!reason) throw validationError("Please give a reason.", { reason: ["Tell the customer what to fix."] });
      await deps.uow(async (repos) => {
        const now = deps.clock();
        const { check, policy, userId } = await reviewable(repos, actor, checkId);
        const graceEndsOn = graceAfterRejection(check.graceEndsOn, todayInLagos(now));
        const decided = await repos.proofOfLife.change({
          id: check.id,
          from: ["SUBMITTED"],
          to: "REJECTED",
          graceEndsOn,
          review: { reviewedById: actor.id, reviewedAt: now, reviewNote: reason },
        });
        if (!decided) throw new AppError("CONFLICT", "Someone else has just decided this check.");
        // The reason is free text and may mention the customer, so it stays out of the permanent audit log.
        await repos.audit.append({
          actorId: actor.id,
          actorRole: actor.role,
          action: "proof_of_life.rejected",
          entityType: "proof_of_life_check",
          entityId: check.id,
          metadata: { policyId: policy.id, dueDate: check.dueDate, graceEndsOn },
        });
        await repos.notifications.create({
          userId,
          type: "proof_of_life.rejected",
          title: "We need another proof of life",
          body: `We could not accept what you sent for policy ${policy.policyNumber}: ${reason}. Please upload a new photo or document${
            policy.status === "PAYOUT_SUSPENDED" ? " so your income can restart" : ` by ${formatDay(graceEndsOn)}`
          }.`,
        });
      });
    },

    async documentUrl(actorInput, documentId) {
      const actor = assertAuthenticated(actorInput);
      const document = await deps.uow(async (repos) => {
        const doc = await repos.documents.findById(documentId);
        const isOwner = doc !== null && actor.customerId !== null && doc.customerId === actor.customerId;
        const isReviewer = can(actor.role, "proof-of-life:review");
        if (!doc || !(isOwner || isReviewer)) throw notFound("Document");
        if (isReviewer) {
          await repos.audit.append({
            actorId: actor.id,
            actorRole: actor.role,
            action: "document.viewed",
            entityType: "document",
            entityId: doc.id,
            metadata: { policyId: doc.policyId, checkId: doc.proofOfLifeCheckId },
          });
        }
        return doc;
      });
      return deps.storage.signedUrl(document.storageKey, SIGNED_URL_SECONDS);
    },
  };
}
