/// <reference types="@cloudflare/workers-types" />

/**
 * Route classification for the edge 404/410 layer.
 *
 * certainly.coop is a client-rendered SPA served from Cloudflare Pages. Pages
 * falls back to index.html with HTTP 200 for any path that has no matching
 * file, so React Router paints its NotFound / "Post not found" screen under a
 * 200. Google reads that as a Soft 404 (GSC alert, 2026-09-06 — fleet #294).
 *
 * This module decides, for a given pathname, whether the SPA shell about to be
 * served is a real page (200) or a not-found page that must carry a real
 * status. It deliberately mirrors the <Route> table in src/App.tsx and the
 * staticPages list in scripts/generate-sitemap.ts — keep the three in sync when
 * adding a route.
 */

/** Routes rendered by src/App.tsx. Trailing slashes are normalised away. */
const STATIC_ROUTES = new Set([
  "/",
  "/services",
  "/services/marketing",
  "/services/operations",
  "/services/technology",
  "/programs",
  "/for/certification-orgs",
  "/for/new-certification",
  "/for/service-providers",
  "/about",
  "/contact", // redirects to / client-side, but the URL is still valid
  "/privacy",
  "/terms",
  "/blog",
  "/auth",
]);

/**
 * URLs from the pre-2026 certainly.coop that no longer have a counterpart.
 * They still carry historical GSC impressions (fleet #294), so they get 410
 * Gone rather than 404 — same de-indexing outcome, but it tells Google the
 * removal is deliberate and permanent.
 */
const GONE_PATHS = new Set(["/careers", "/checkout", "/insights"]);

/** Retired sections of the old site — every URL beneath them is gone. */
const GONE_PREFIXES = ["/archive", "/our-work"];

/** Strip the trailing slash so /about and /about/ classify identically. */
function normalise(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

/**
 * A request for a file (/assets/index-x.js, /favicon.ico, /sitemap.xml) rather
 * than a page. Left alone: the asset server already handles these, and we must
 * never stamp 404 on a real asset.
 */
function isFileRequest(pathname: string): boolean {
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return last.includes(".");
}

function isGone(pathname: string): boolean {
  if (GONE_PATHS.has(pathname)) return true;
  return GONE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Does a published post exist for this slug?
 *
 * Returns null when we cannot tell (network error, Supabase down, missing
 * binding). Callers must treat null as "assume it exists" — a transient
 * Supabase failure must never 404 a live article.
 */
export async function publishedPostExists(
  env: { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string },
  slug: string,
  fetcher: typeof fetch = fetch
): Promise<boolean | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;

  try {
    const params = new URLSearchParams({
      slug: `eq.${slug}`,
      status: "eq.published",
      select: "slug",
      limit: "1",
    });
    const res = await fetcher(
      `${env.SUPABASE_URL}/rest/v1/blog_posts?${params}`,
      {
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
          Accept: "application/json",
        },
      }
    );

    if (!res.ok) return null;

    const rows = (await res.json()) as unknown[];
    return rows.length > 0;
  } catch {
    return null;
  }
}

/**
 * The HTTP status the SPA shell should be served with, or null to leave the
 * asset server's own response untouched.
 */
export async function resolveNotFoundStatus(
  pathname: string,
  env: { SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string },
  fetcher: typeof fetch = fetch
): Promise<404 | 410 | null> {
  if (isFileRequest(pathname)) return null;

  const path = normalise(pathname);

  if (STATIC_ROUTES.has(path)) return null;

  // Authenticated app surface. Never indexed, and the shell is the real page.
  if (path === "/admin" || path.startsWith("/admin/")) return null;

  if (isGone(path)) return 410;

  const blogPost = path.match(/^\/blog\/([^/]+)$/);
  if (blogPost) {
    const exists = await publishedPostExists(env, blogPost[1], fetcher);
    return exists === false ? 404 : null;
  }

  return 404;
}
