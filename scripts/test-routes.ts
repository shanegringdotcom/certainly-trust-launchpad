/**
 * Tests for the edge 404/410 classifier in functions/routes.ts.
 *
 * Run with: npm run test:routes
 *
 * Regression cover for the Soft 404 defect in fleet #294 — certainly.coop
 * returned HTTP 200 with a client-rendered not-found page for every unmatched
 * URL. The Supabase lookup is stubbed so this needs no network or credentials.
 */
import { resolveNotFoundStatus } from "../functions/routes";

const env = { SUPABASE_URL: "https://stub.invalid", SUPABASE_ANON_KEY: "stub" };

/** Stub PostgREST: returns a row only for slugs in `published`. */
function stubFetch(published: string[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const slug = (url.searchParams.get("slug") || "").replace(/^eq\./, "");
    const rows = published.includes(slug) ? [{ slug }] : [];
    return new Response(JSON.stringify(rows), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

/** Stub that always fails, to prove we fail open rather than 404 a real post. */
const failingFetch = (async () => {
  throw new Error("supabase unreachable");
}) as typeof fetch;

const LIVE_SLUG = "what-is-certification-marketing";
const fetcher = stubFetch([LIVE_SLUG]);

type Case = [name: string, path: string, expected: 404 | 410 | null, f?: typeof fetch];

const cases: Case[] = [
  // Real pages keep their 200.
  ["home", "/", null],
  ["about", "/about", null],
  ["about with trailing slash", "/about/", null],
  ["nested service route", "/services/marketing", null],
  ["blog index", "/blog", null],
  ["published post", `/blog/${LIVE_SLUG}`, null],
  ["published post, trailing slash", `/blog/${LIVE_SLUG}/`, null],
  ["admin shell", "/admin/posts/abc123", null],

  // Static files are the asset server's business, never ours.
  ["hashed js bundle", "/assets/index-DRiPs7d2.js", null],
  ["sitemap", "/sitemap.xml", null],
  ["robots", "/robots.txt", null],
  ["favicon", "/favicon.ico", null],

  // Retired legacy URLs from fleet #294 -> 410 Gone.
  ["legacy /archive/perform", "/archive/perform", 410],
  ["legacy /archive/core", "/archive/core", 410],
  ["legacy /archive/priorities", "/archive/priorities", 410],
  ["legacy /careers", "/careers", 410],
  ["legacy /checkout", "/checkout", 410],
  ["legacy /insights", "/insights", 410],
  ["legacy /our-work/delos-website", "/our-work/delos-website", 410],
  ["legacy section index", "/our-work", 410],

  // Everything else unmatched -> 404.
  ["unknown path", "/totally-bogus-9x7", 404],
  ["unknown nested path", "/services/does-not-exist", 404],
  ["unknown blog slug", "/blog/ranger-bogus-control-9x7", 404],

  // Supabase down: assume the post exists rather than 404 a live article.
  ["blog slug, supabase unreachable", "/blog/anything", null, failingFetch],
  ["blog slug, no binding", "/blog/anything", null, undefined],
];

let failed = 0;
for (const [name, path, expected, override] of cases) {
  const useEnv = name === "blog slug, no binding" ? {} : env;
  const useFetch = override ?? fetcher;
  const actual = await resolveNotFoundStatus(path, useEnv, useFetch);
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(
    `${ok ? "ok  " : "FAIL"}  ${String(expected ?? 200).padEnd(3)} expected  ${path}  (${name})${
      ok ? "" : ` -- got ${actual ?? 200}`
    }`
  );
}

console.log(`\n${cases.length - failed}/${cases.length} passed`);
if (failed > 0) process.exit(1);
