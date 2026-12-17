// Unprotected routes: the consent page (/authorize), Google's redirect back (/callback) and a
// small landing page. Follows the library's upstream sign-in pattern: per-client consent first,
// then Google, with every step bound to the user's browser.
import { AuthorizationError, CimdFetchError, authorizationErrorRedirect } from "@cloudflare/workers-oauth-provider";
import {
  READONLY_SCOPE,
  READWRITE_SCOPE,
  exchangeGoogleCode,
  expiresAt,
  googleAuthorizeUrl,
  grantedScopes,
  gscScope,
  parseList,
  randomString,
  readIdTokenClaims,
  s256,
  writeToolsEnabled
} from "./google.js";

export const authHandler = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/authorize" && request.method === "GET") {
        return await showConsent(request, env);
      }
      if (url.pathname === "/authorize" && request.method === "POST") {
        return await handleConsent(request, env);
      }
      if (url.pathname === "/callback" && request.method === "GET") {
        return await handleGoogleCallback(request, env);
      }
      if (url.pathname === "/" && request.method === "GET") {
        return html(landingPage(env));
      }
      return new Response("Not found", { status: 404 });
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) {
        return Response.redirect(error.redirectTo, 302);
      }
      if (error instanceof AuthorizationError) {
        return errorPage(error.description, 400);
      }
      if (error instanceof CimdFetchError) {
        return errorPage("This app could not be verified.", 400);
      }
      throw error;
    }
  }
};

async function showConsent(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  const remember = rememberOptions(env);

  if (remember && (await oauth.isConsentRemembered(request, authRequest, remember))) {
    return redirectToGoogle(env, authRequest, new Headers());
  }

  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set("content-type", "text/html; charset=utf-8");
  return new Response(consentPage(env, details, consent.handle), { headers: consent.headers });
}

async function handleConsent(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "");

  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(request, handle);
    denied.headers.set("location", denied.redirectTo);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const remember = rememberOptions(env);
  const approved = await oauth.approveConsent(request, handle, remember ? { remember } : undefined);
  return redirectToGoogle(env, approved.request, approved.headers);
}

async function redirectToGoogle(env, authRequest, headers) {
  const verifier = randomString(48);
  const upstream = await env.OAUTH_PROVIDER.beginUpstream(authRequest, {
    data: { verifier },
    headers
  });
  upstream.headers.set("location", googleAuthorizeUrl(env, { state: upstream.state, codeChallenge: await s256(verifier) }));
  return new Response(null, { status: 302, headers: upstream.headers });
}

async function handleGoogleCallback(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  const params = new URL(request.url).searchParams;
  const { request: original, data, headers } = await oauth.finishUpstream(request);

  if (params.get("error") || !params.get("code")) {
    headers.set("location", authorizationErrorRedirect(original, "access_denied", "Google sign-in was cancelled or failed."));
    return new Response(null, { status: 302, headers });
  }

  const tokens = await exchangeGoogleCode(env, params.get("code"), data.verifier);
  const claims = readIdTokenClaims(tokens.id_token);
  const email = String(claims.email ?? "").toLowerCase();

  const allowedEmails = parseList(env.ALLOWED_GOOGLE_EMAILS);
  if (allowedEmails.length > 0 && (!claims.email_verified || !allowedEmails.includes(email))) {
    headers.set("location", authorizationErrorRedirect(original, "access_denied", "This Google account is not allowed on this server."));
    return new Response(null, { status: 302, headers });
  }

  const scopes = grantedScopes(tokens);
  const hasSearchConsole = scopes.includes(gscScope(env)) || scopes.includes(READWRITE_SCOPE) || scopes.includes(READONLY_SCOPE);
  if (!hasSearchConsole) {
    headers.set("location", authorizationErrorRedirect(original, "access_denied", "Search Console access was not granted on Google's consent screen."));
    return new Response(null, { status: 302, headers });
  }

  if (!tokens.refresh_token) {
    // Without a refresh token the connection would die after an hour.
    headers.set("location", authorizationErrorRedirect(original, "server_error", "Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again."));
    return new Response(null, { status: 302, headers });
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: `google-${claims.sub}`,
    metadata: { email },
    scope: original.scope,
    props: {
      email,
      googleAccessToken: tokens.access_token,
      googleRefreshToken: tokens.refresh_token,
      googleExpiresAt: expiresAt(tokens)
    }
  });
  headers.set("location", redirectTo);
  return new Response(null, { status: 302, headers });
}

function rememberOptions(env) {
  return env.CONSENT_SECRET && env.CONSENT_SECRET.length >= 32 ? { secret: env.CONSENT_SECRET } : null;
}

const escape = (value) => String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

function consentPage(env, details, handle) {
  const name = escape(details.clientName);
  const origin = details.clientDomain
    ? `Published by <strong>${escape(details.clientDomain)}</strong>.`
    : "This app registered itself, so its name is not verified.";
  const access = writeToolsEnabled(env)
    ? "read your Search Console data and submit sitemaps"
    : "read your Search Console data (read-only)";
  return page(
    `Allow ${name}?`,
    `<h1>Allow <strong>${name}</strong> to use your Google Search Console?</h1>
<p>${origin}</p>
<p>Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${details.redirectIsLoopback ? "<p class=warn><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>" : ""}
<p>Next, Google will ask you to sign in and let this server ${access}.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <button name="decision" value="approve">Continue with Google</button>
  <button name="decision" value="deny" class=secondary>Cancel</button>
</form>`
  );
}

function landingPage(env) {
  const base = escape((env.PUBLIC_URL ?? "").replace(/\/+$/, ""));
  return page(
    "Google Search Console MCP",
    `<h1>Google Search Console MCP</h1>
<p>A remote MCP server for Google Search Console. Add <code>${base}/mcp</code> as a custom connector in Claude, then sign in with Google.</p>`
  );
}

function errorPage(message, status) {
  return html(page("Could not continue", `<h1>Could not continue</h1><p>${escape(message)}</p><p>Start connecting again from your app.</p>`), status);
}

function page(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1.25rem;line-height:1.5;color:#1f2328}
h1{font-size:1.3rem}button{font:inherit;padding:.55rem 1rem;border-radius:.4rem;border:1px solid #1f6feb;background:#1f6feb;color:#fff;cursor:pointer;margin-right:.5rem}
button.secondary{background:#fff;color:#1f2328;border-color:#d0d7de}.warn{background:#fff8c5;padding:.6rem;border-radius:.4rem}code{background:#f6f8fa;padding:.1rem .3rem;border-radius:.3rem}
</style></head><body>${body}</body></html>`;
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "frame-ancestors 'none'",
      "x-frame-options": "DENY"
    }
  });
}
