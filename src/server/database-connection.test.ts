import { describe, expect, it } from "vitest";
import { databaseTls, isLocalDatabase } from "./database-connection";

const local = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const hosted = "postgresql://user:secret@db.example.com:5432/postgres";

describe("isLocalDatabase", () => {
  it.each([local, "postgresql://u:p@localhost:5432/x", "postgresql://u:p@[::1]:5432/x"])("accepts %s", (url) => {
    expect(isLocalDatabase(url)).toBe(true);
  });

  it.each([hosted, "postgresql://u:p@localhost.example.com/x", "postgresql://localhost:p@db.example.com/x"])(
    "rejects %s",
    (url) => {
      expect(isLocalDatabase(url)).toBe(false);
    },
  );
});

describe("databaseTls", () => {
  it("leaves local connections alone", () => {
    expect(databaseTls(local)).toBeUndefined();
  });

  it("verifies the certificate of any other database", () => {
    expect(databaseTls(hosted, "PEM")).toEqual({ rejectUnauthorized: true, ca: "PEM" });
  });

  it("still requires verified TLS when no authority is configured", () => {
    expect(databaseTls(hosted)).toEqual({ rejectUnauthorized: true });
  });
});
