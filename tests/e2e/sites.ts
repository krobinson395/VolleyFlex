// The two sites that playwright.config.ts starts from the same build.

/** Accounts are off here, as on the live site. The pickup tests use this one. */
export const pickupSite = "http://localhost:3100";

/** Accounts are on here. */
export const accountsSite = "http://localhost:3101";

export const databaseUrl = "http://127.0.0.1:54321";

/** What each site is told. A setting that is empty can't be filled in by a local .env file. */
export const pickupSettings = {
  SUPABASE_URL: databaseUrl,
  SUPABASE_PUBLISHABLE_KEY: "",
  ACCOUNTS_ON: "",
};
export const accountsSettings = {
  SUPABASE_URL: databaseUrl,
  // Not a secret: every local Supabase database has this key, and it opens no other.
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH",
  ACCOUNTS_ON: "true",
};
