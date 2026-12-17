import { assertSiteAllowed, isSiteAllowed } from "./sites.js";

// `config` must provide getAccessToken(): Promise<string>, allowedSites and enableWriteTools.
// The local CLI reads a token file; the remote Worker passes the signed-in user's Google token.

const WEBMASTERS_API = "https://www.googleapis.com/webmasters/v3";
const URL_INSPECTION_API = "https://searchconsole.googleapis.com/v1";

export async function listSites(config) {
  const body = await googleRequest(config, `${WEBMASTERS_API}/sites`);
  const siteEntry = body.siteEntry ?? [];
  return {
    siteEntry: siteEntry.filter((site) => isSiteAllowed(config, site.siteUrl))
  };
}

export async function searchAnalytics(config, args) {
  const siteUrl = requireString(args, "siteUrl");
  assertSiteAllowed(config, siteUrl);

  const requestBody = {
    startDate: requireDate(args, "startDate"),
    endDate: requireDate(args, "endDate"),
    dimensions: optionalArray(args.dimensions, "dimensions"),
    dimensionFilterGroups: optionalFilterGroups(args.dimensionFilterGroups),
    type: optionalEnum(args.type ?? args.searchType, "type", ["web", "image", "video", "news", "googleNews", "discover"]),
    aggregationType: optionalEnum(args.aggregationType, "aggregationType", ["auto", "byPage", "byProperty", "byNewsShowcasePanel"]),
    rowLimit: clampInteger(args.rowLimit ?? 1000, "rowLimit", 1, 25000),
    startRow: clampInteger(args.startRow ?? 0, "startRow", 0, 1000000),
    dataState: optionalEnum(args.dataState, "dataState", ["final", "all", "hourly_all"])
  };

  return googleRequest(config, `${WEBMASTERS_API}/sites/${encodePath(siteUrl)}/searchAnalytics/query`, {
    method: "POST",
    body: requestBody
  });
}

export async function inspectUrl(config, args) {
  const siteUrl = requireString(args, "siteUrl");
  assertSiteAllowed(config, siteUrl);

  return googleRequest(config, `${URL_INSPECTION_API}/urlInspection/index:inspect`, {
    method: "POST",
    body: {
      siteUrl,
      inspectionUrl: requireString(args, "inspectionUrl"),
      languageCode: args.languageCode ?? "en-US"
    }
  });
}

export async function listSitemaps(config, args) {
  const siteUrl = requireString(args, "siteUrl");
  assertSiteAllowed(config, siteUrl);

  const url = new URL(`${WEBMASTERS_API}/sites/${encodePath(siteUrl)}/sitemaps`);
  if (args.sitemapIndex) {
    url.searchParams.set("sitemapIndex", String(args.sitemapIndex));
  }

  return googleRequest(config, url.toString());
}

export async function getSitemap(config, args) {
  const siteUrl = requireString(args, "siteUrl");
  assertSiteAllowed(config, siteUrl);
  return googleRequest(config, `${WEBMASTERS_API}/sites/${encodePath(siteUrl)}/sitemaps/${encodePath(requireString(args, "sitemapUrl"))}`);
}

export async function submitSitemap(config, args) {
  assertWriteEnabled(config);
  const siteUrl = requireString(args, "siteUrl");
  assertSiteAllowed(config, siteUrl);
  return googleRequest(config, `${WEBMASTERS_API}/sites/${encodePath(siteUrl)}/sitemaps/${encodePath(requireString(args, "sitemapUrl"))}`, {
    method: "PUT"
  });
}

function assertWriteEnabled(config) {
  if (!config.enableWriteTools) {
    throw new Error("Write tools are disabled. Set GSC_ENABLE_WRITE_TOOLS=1 and re-run auth with write scope.");
  }
}

async function googleRequest(config, url, options = {}) {
  const accessToken = await config.getAccessToken();
  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
      ...(options.body ? { "content-type": "application/json" } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  if (response.status === 204) {
    return { ok: true };
  }

  const text = await response.text();
  const body = parseResponseBody(text);
  if (!response.ok) {
    throw new Error(`Google Search Console API failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body;
}

function parseResponseBody(text) {
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function encodePath(value) {
  return encodeURIComponent(value);
}

function requireString(args, name) {
  const value = args?.[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Missing required string: ${name}`);
  }
  return value;
}

function requireDate(args, name) {
  const value = requireString(args, name);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} must be YYYY-MM-DD`);
  }
  return value;
}

function optionalArray(value, name) {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${name} must be an array of strings`);
  }
  return value;
}

function optionalFilterGroups(value) {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new Error("dimensionFilterGroups must be an array");
  }
  return value;
}

function optionalEnum(value, name, allowed) {
  if (value === undefined) {
    return undefined;
  }
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
  }
  return value;
}

function clampInteger(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}
