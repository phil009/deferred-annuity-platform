import { isoDateToUtc, utcToIsoDate, type IsoDate } from "@/domain/calendar";
import type { DbClient } from "../db";

export type KycStatus = "PENDING" | "VERIFIED" | "REJECTED";

export interface CustomerRecord {
  id: string;
  userId: string;
  fullName: string;
  dateOfBirth: IsoDate;
  phone: string;
  addressLine: string;
  city: string;
  state: string;
  ninLast4: string;
  kycStatus: KycStatus;
}

export interface NewCustomer extends Omit<CustomerRecord, "id"> {
  /** HMAC of the NIN. The NIN itself is never stored. */
  ninHash: string;
}

export interface CustomerRepository {
  findByUserId(userId: string): Promise<CustomerRecord | null>;
  findById(id: string): Promise<CustomerRecord | null>;
  existsByNinHash(ninHash: string): Promise<boolean>;
  create(input: NewCustomer): Promise<CustomerRecord>;
}

const select = {
  id: true,
  userId: true,
  fullName: true,
  dateOfBirth: true,
  phone: true,
  addressLine: true,
  city: true,
  state: true,
  ninLast4: true,
  kycStatus: true,
} as const;

type Row = Omit<CustomerRecord, "dateOfBirth"> & { dateOfBirth: Date };

const toRecord = (row: Row): CustomerRecord => ({ ...row, dateOfBirth: utcToIsoDate(row.dateOfBirth) });

export function prismaCustomerRepository(client: DbClient): CustomerRepository {
  return {
    async findByUserId(userId) {
      const row = await client.customer.findUnique({ where: { userId }, select });
      return row ? toRecord(row) : null;
    },
    async findById(id) {
      const row = await client.customer.findUnique({ where: { id }, select });
      return row ? toRecord(row) : null;
    },
    async existsByNinHash(ninHash) {
      return (await client.customer.count({ where: { ninHash } })) > 0;
    },
    async create(input) {
      const row = await client.customer.create({
        data: { ...input, dateOfBirth: isoDateToUtc(input.dateOfBirth) },
        select,
      });
      return toRecord(row);
    },
  };
}
