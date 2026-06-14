import {
  getSitemap,
  inspectUrl,
  listSitemaps,
  listSites,
  searchAnalytics,
  submitSitemap
} from "./google-search-console.js";

const siteUrl = {
  type: "string",
  description: "Search Console property URL, for example https://www.example.com/ or sc-domain:example.com"
};

export function toolDefinitions(config) {
  const tools = [
    {
      name: "gsc_list_sites",
      description: "List Search Console properties visible to the authenticated user, filtered by GSC_ALLOWED_SITES when configured.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {}
      }
    },
    {
      name: "gsc_search_analytics",
      description: "Query Google Search Console search performance data.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["siteUrl", "startDate", "endDate"],
        properties: {
          siteUrl,
          startDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          endDate: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
          dimensions: {
            type: "array",
            items: {
              type: "string",
              enum: ["date", "hour", "query", "page", "country", "device", "searchAppearance"]
            }
          },
          dimensionFilterGroups: { type: "array" },
          type: { type: "string", enum: ["web", "image", "video", "news", "googleNews", "discover"] },
          searchType: {
            type: "string",
            enum: ["web", "image", "video", "news", "googleNews", "discover"],
            description: "Deprecated Google API alias. Prefer type."
          },
          aggregationType: { type: "string", enum: ["auto", "byPage", "byProperty", "byNewsShowcasePanel"] },
          dataState: { type: "string", enum: ["final", "all", "hourly_all"] },
          rowLimit: { type: "integer", minimum: 1, maximum: 25000, default: 1000 },
          startRow: { type: "integer", minimum: 0, default: 0 }
        }
      }
    },
    {
      name: "gsc_url_inspect",
      description: "Inspect the Google index status for one URL.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["siteUrl", "inspectionUrl"],
        properties: {
          siteUrl,
          inspectionUrl: { type: "string" },
          languageCode: { type: "string", default: "en-US" }
        }
      }
    },
    {
      name: "gsc_list_sitemaps",
      description: "List sitemaps for a Search Console property.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["siteUrl"],
        properties: {
          siteUrl,
          sitemapIndex: { type: "string" }
        }
      }
    },
    {
      name: "gsc_get_sitemap",
      description: "Get metadata for one sitemap.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["siteUrl", "sitemapUrl"],
        properties: {
          siteUrl,
          sitemapUrl: { type: "string" }
        }
      }
    }
  ];

  if (config.enableWriteTools) {
    tools.push({
      name: "gsc_submit_sitemap",
      description: "Submit a sitemap. Requires GSC_ENABLE_WRITE_TOOLS=1 and write-scope OAuth token.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["siteUrl", "sitemapUrl"],
        properties: {
          siteUrl,
          sitemapUrl: { type: "string" }
        }
      }
    });
  }

  return tools;
}

export async function callTool(config, name, args) {
  switch (name) {
    case "gsc_list_sites":
      return listSites(config);
    case "gsc_search_analytics":
      return searchAnalytics(config, args);
    case "gsc_url_inspect":
      return inspectUrl(config, args);
    case "gsc_list_sitemaps":
      return listSitemaps(config, args);
    case "gsc_get_sitemap":
      return getSitemap(config, args);
    case "gsc_submit_sitemap":
      return submitSitemap(config, args);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
