/** How we connect to Postgres. Shared by the app and the seed script. */

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isLocalDatabase(connectionString: string): boolean {
  return LOCAL_HOSTS.has(new URL(connectionString).hostname);
}

/**
 * TLS settings for the driver, which otherwise connects in plain text without complaint.
 * Any database that isn't on this machine must present a certificate we can verify. Supabase
 * signs with its own authority, so its certificate is passed in; without it the connection fails.
 */
export function databaseTls(connectionString: string, caCertificate?: string) {
  if (isLocalDatabase(connectionString)) return undefined;
  return { rejectUnauthorized: true, ...(caCertificate ? { ca: caCertificate } : {}) };
}
