import type { AllowedMimeType } from "@/domain/documents/file-type";
import type { DbClient } from "../db";

export type EvidenceType = "SELFIE" | "ID_DOCUMENT";

export interface NewDocument {
  customerId: string;
  policyId: string;
  proofOfLifeCheckId: string;
  type: EvidenceType;
  storageKey: string;
  mimeType: AllowedMimeType;
  sizeBytes: number;
  /** Shows later that the stored file is the one that was sent in. */
  sha256: string;
  uploadedById: string;
}

export interface DocumentRecord {
  id: string;
  customerId: string;
  policyId: string | null;
  proofOfLifeCheckId: string | null;
  type: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}

export interface DocumentRepository {
  create(input: NewDocument): Promise<void>;
  findById(id: string): Promise<DocumentRecord | null>;
  /** Newest first. */
  listByCheck(checkId: string): Promise<DocumentRecord[]>;
}

const select = {
  id: true,
  customerId: true,
  policyId: true,
  proofOfLifeCheckId: true,
  type: true,
  storageKey: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} as const;

export function prismaDocumentRepository(client: DbClient): DocumentRepository {
  return {
    async create(input) {
      await client.document.create({ data: input });
    },
    async findById(id) {
      return client.document.findUnique({ where: { id }, select });
    },
    async listByCheck(proofOfLifeCheckId) {
      return client.document.findMany({ where: { proofOfLifeCheckId }, select, orderBy: { createdAt: "desc" } });
    },
  };
}
