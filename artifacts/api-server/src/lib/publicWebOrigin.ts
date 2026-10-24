// Verified published address. Update this when the product's canonical domain
// changes, or explicitly configure PUBLIC_WEB_ORIGIN in the server environment.
export const PRODUCTION_WEB_ORIGIN = "https://the-next-season.replit.app";

type OriginEnvironment = Partial<Record<"NODE_ENV" | "PUBLIC_WEB_ORIGIN" | "REPLIT_DEV_DOMAIN", string>>;

export function getPublicWebOrigin(env: OriginEnvironment = process.env): string {
  // These are operator/platform-owned values, never Host, Forwarded, or Origin
  // request headers. Preview invitations must point at their own development DB.
  const configured = env.PUBLIC_WEB_ORIGIN || (
    env.NODE_ENV === "production" ? PRODUCTION_WEB_ORIGIN :
      env.REPLIT_DEV_DOMAIN ? `https://${env.REPLIT_DEV_DOMAIN}` : undefined
  );
  if (!configured) throw new Error("Public web origin is not configured");
  const url = new URL(configured);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Public web origin must be an HTTPS origin without credentials, path, or query");
  }
  return url.origin;
}
