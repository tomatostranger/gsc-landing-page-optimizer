// Pure helpers shared by the local stdio server and the remote Worker.

export function isSiteAllowed(config, siteUrl) {
  const allowed = config.allowedSites ?? [];
  return allowed.length === 0 || allowed.includes(siteUrl);
}

export function assertSiteAllowed(config, siteUrl) {
  if (!isSiteAllowed(config, siteUrl)) {
    throw new Error(`Site is not allowed by GSC_ALLOWED_SITES: ${siteUrl}`);
  }
}

export function parseAllowedSites(raw) {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((site) => site.trim())
    .filter(Boolean);
}
