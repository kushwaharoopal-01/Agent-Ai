import { NextRequest } from "next/server";
import {
  OPPORTUNITY_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import {
  extractAndMatchOpportunities,
  GeminiError,
  triageSearchResults,
  understandStudent,
} from "@/lib/gemini";
import {
  fetchTinyFishUrls,
  searchTinyFish,
  TinyFishError,
  type TinyFishSearchResult,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  PageProgress,
  RadarSSEEvent,
  SourceReport,
  SourceStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXCLUDE_SOCIAL_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

function formatDateYYYYMMDD(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeDedupeKey(title: string, org: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .trim();
  return `${norm(title)}::${norm(org)}`;
}

function infoRichnessScore(item: OpportunityItem): number {
  let score = item.fit_score;
  if (item.deadline_iso) score += 5;
  if (item.stipend_or_prize) score += 3;
  if (item.evidence) score += 2;
  if (item.keyword_matches.length > 0) score += item.keyword_matches.length;
  return score;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export async function POST(req: NextRequest) {
  let body: {
    lookingFor?: string;
    profile?: string;
    categories?: string[];
  };

  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: "Invalid request body" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const lookingFor = (body.lookingFor ?? "").trim();
  const profile = (body.profile ?? "").trim();
  const rawCategories = Array.isArray(body.categories) ? body.categories : [];
  const selectedCategories = rawCategories.filter(
    (c): c is OpportunityCategory =>
      OPPORTUNITY_CATEGORIES.includes(c as OpportunityCategory)
  );

  if (!lookingFor) {
    return new Response(
      JSON.stringify({ error: "Please tell us what you are looking for." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: RadarSSEEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      };

      try {
        const now = new Date();
        const today = formatDateYYYYMMDD(now);
        const sixtyDaysAgo = formatDateYYYYMMDD(
          new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000)
        );

        // STEP 1 - UNDERSTAND
        send({
          type: "step",
          step: "understand",
          message: "Understanding your profile and goals...",
        });

        const understanding = await understandStudent({
          lookingFor,
          profile,
          selectedCategories,
          today,
        });

        console.log("[Radar] Step 1 Understanding:", {
          categories: understanding.categories,
          keywords: understanding.keywords,
          level: understanding.level,
          location_preference: understanding.location_preference,
          queries: understanding.search_queries,
        });

        send({ type: "understanding", data: understanding });

        // STEP 2 - GATHER (A and B in parallel)
        send({
          type: "step",
          step: "search",
          message: "Searching trusted sites...",
        });

        const activeSources = TRUSTED_SOURCES.filter((s) =>
          understanding.categories.includes(s.category)
        );
        const activeDomains = activeSources.map((s) => s.domain);

        const searchPromise = (async (): Promise<TinyFishSearchResult[]> => {
          const queryCalls = understanding.search_queries.map((q) =>
            searchTinyFish({
              query: q,
              location: "IN",
              language: "en",
              after_date: sixtyDaysAgo,
              include_domains: activeDomains,
              purpose: `Find currently open ${understanding.categories.join(", ")} for an Indian college student`,
            }).catch((err) => {
              if (err instanceof TinyFishError && [401, 402, 429].includes(err.status)) {
                throw err;
              }
              console.warn(`[Radar] Search query failed ("${q}"):`, err);
              return { results: [] };
            })
          );

          const openWebQuery = understanding.search_queries[0] ?? lookingFor;
          const openWebCall = searchTinyFish({
            query: openWebQuery,
            location: "IN",
            language: "en",
            after_date: sixtyDaysAgo,
            exclude_domains: EXCLUDE_SOCIAL_DOMAINS,
            purpose: "Find currently open student opportunities in India",
          }).catch((err) => {
            if (err instanceof TinyFishError && [401, 402, 429].includes(err.status)) {
              throw err;
            }
            console.warn("[Radar] Open-web search failed:", err);
            return { results: [] };
          });

          const responses = await Promise.all([...queryCalls, openWebCall]);
          const seenUrls = new Set<string>();
          const domainCounts = new Map<string, number>();
          const merged: TinyFishSearchResult[] = [];

          for (const resp of responses) {
            for (const r of resp.results) {
              if (!r.url || seenUrls.has(r.url)) continue;
              const host = getHostname(r.url);
              const count = domainCounts.get(host) ?? 0;
              if (count >= 3) continue;
              seenUrls.add(r.url);
              domainCounts.set(host, count + 1);
              merged.push(r);
            }
          }

          console.log(
            `[Radar] Step 2A Search results: ${merged.length} unique URLs (max 3/domain)`
          );
          return merged;
        })();

        // Step 2B: Source listing pages + Internshala keyword URLs
        const listingUrls = activeSources.map((s) => s.url);
        const internshalaKeywordUrls: string[] = [];
        if (understanding.categories.includes("Internships")) {
          for (const kw of understanding.keywords.slice(0, 2)) {
            const slug = slugifyKeyword(kw);
            if (slug) {
              internshalaKeywordUrls.push(
                `https://internshala.com/internships/${slug}-internship/`
              );
            }
          }
        }

        const searchResults = await searchPromise;

        // STEP 3 - TRIAGE SEARCH RESULTS
        const triaged = await triageSearchResults({
          results: searchResults,
          keywords: understanding.keywords,
          today,
        });
        console.log("[Radar] Step 3 Triaged URLs:", triaged);

        // STEP 4 - FETCH
        send({
          type: "step",
          step: "fetch",
          message: "Reading opportunity pages...",
        });

        const urlToSourceName = new Map<string, string>();
        for (const s of activeSources) {
          urlToSourceName.set(s.url, s.name);
        }
        for (const u of internshalaKeywordUrls) {
          urlToSourceName.set(u, "Internshala");
        }
        for (const t of triaged) {
          if (!urlToSourceName.has(t.url)) {
            const host = getHostname(t.url);
            const matchedSource = TRUSTED_SOURCES.find(
              (s) => host === s.domain || host.endsWith(`.${s.domain}`)
            );
            urlToSourceName.set(t.url, matchedSource?.name ?? (host || "Web"));
          }
        }

        const allUrlsToFetch = Array.from(
          new Set([
            ...listingUrls,
            ...internshalaKeywordUrls,
            ...triaged.map((t) => t.url),
          ])
        );

        const pageProgressMap = new Map<string, PageProgress>();
        for (const u of allUrlsToFetch) {
          pageProgressMap.set(u, {
            url: u,
            label: urlToSourceName.get(u) ?? getHostname(u),
            status: "reading",
          });
        }
        send({
          type: "pages",
          pages: Array.from(pageProgressMap.values()),
        });

        const fetchResponse = await fetchTinyFishUrls(allUrlsToFetch);

        const fetchedByUrl = new Map<
          string,
          { text: string; title: string; chars: number }
        >();
        for (const item of fetchResponse.results) {
          const text = item.text ?? "";
          const chars = text.length;
          fetchedByUrl.set(item.url, {
            text,
            title: item.title ?? "",
            chars,
          });
          console.log(`[Radar] Step 4 Fetched ${item.url}: ${chars} chars`);
        }

        for (const errItem of fetchResponse.errors) {
          if (errItem.url) {
            console.warn(
              `[Radar] Step 4 Fetch error for ${errItem.url}:`,
              errItem.error ?? errItem.message
            );
          }
        }

        // Update page pills & source statuses
        const internshalaKwSet = new Set(internshalaKeywordUrls);
        const pagesToExtract: Array<{
          url: string;
          sourceName: string;
          text: string;
        }> = [];

        for (const u of allUrlsToFetch) {
          const fetched = fetchedByUrl.get(u);
          let status: "ok" | "thin" | "failed" = "failed";
          if (fetched) {
            status = fetched.chars >= 500 ? "ok" : "thin";
          }
          const existing = pageProgressMap.get(u);
          if (existing) {
            existing.status = status;
          }

          // Ignore Internshala keyword URLs if they failed or returned thin text
          if (internshalaKwSet.has(u) && status !== "ok") {
            continue;
          }

          if (fetched && fetched.chars >= 150) {
            pagesToExtract.push({
              url: u,
              sourceName: urlToSourceName.get(u) ?? "Web",
              text: fetched.text,
            });
          }
        }

        send({
          type: "pages",
          pages: Array.from(pageProgressMap.values()),
        });

        const sourceReports: SourceReport[] = TRUSTED_SOURCES.map((s) => {
          const isUsed = understanding.categories.includes(s.category);
          if (!isUsed) {
            return {
              ...s,
              status: "unused" as SourceStatus,
              opportunitiesFound: 0,
            };
          }
          const fetched = fetchedByUrl.get(s.url);
          const status: SourceStatus = !fetched
            ? "failed"
            : fetched.chars >= 500
              ? "ok"
              : "thin";
          return {
            ...s,
            status,
            opportunitiesFound: 0,
            chars: fetched?.chars ?? 0,
          };
        });

        send({ type: "source_status", sources: sourceReports });

        // STEP 5 - EXTRACT AND MATCH (max 4 concurrent Gemini calls)
        send({
          type: "step",
          step: "match",
          message: `Matching opportunities across ${pagesToExtract.length} pages...`,
        });

        const extractedPerPage = await runWithConcurrency(
          pagesToExtract,
          4,
          async (page) => {
            try {
              const items = await extractAndMatchOpportunities({
                pageText: page.text,
                pageUrl: page.url,
                sourceName: page.sourceName,
                today,
                keywords: understanding.keywords,
                profile,
                lookingFor,
              });
              console.log(
                `[Radar] Step 5 Extracted ${items.length} item(s) from ${page.url}`
              );
              return items;
            } catch (err) {
              if (err instanceof GeminiError) throw err;
              console.warn(
                `[Radar] Step 5 Extraction failed for ${page.url}:`,
                err
              );
              return [];
            }
          }
        );

        const allExtracted = extractedPerPage.flat();

        // STEP 6 - VALIDATE AND RANK (in code)
        let droppedExpired = 0;
        const validItems: OpportunityItem[] = [];

        for (const item of allExtracted) {
          if (item.deadline_iso && item.deadline_iso < today) {
            droppedExpired++;
            continue;
          }
          validItems.push({
            ...item,
            deadline_text: item.deadline_iso
              ? item.deadline_text
              : "Deadline not listed - check link",
          });
        }

        console.log(
          `[Radar] Step 6 Validation: ${allExtracted.length} extracted, ${droppedExpired} dropped as expired, ${validItems.length} valid`
        );

        // Dedupe by normalized title + organization, keeping the one with more info
        const dedupedMap = new Map<string, OpportunityItem>();
        for (const item of validItems) {
          const key = normalizeDedupeKey(item.title, item.organization);
          const existing = dedupedMap.get(key);
          if (
            !existing ||
            infoRichnessScore(item) > infoRichnessScore(existing)
          ) {
            dedupedMap.set(key, item);
          }
        }

        const ranked = Array.from(dedupedMap.values())
          .sort((a, b) => {
            if (b.fit_score !== a.fit_score) {
              return b.fit_score - a.fit_score;
            }
            if (a.deadline_iso && b.deadline_iso) {
              return a.deadline_iso.localeCompare(b.deadline_iso);
            }
            if (a.deadline_iso) return -1;
            if (b.deadline_iso) return 1;
            return 0;
          })
          .slice(0, 30);

        // Update source opportunity counts
        const finalSources = sourceReports.map((sr) => {
          const count = ranked.filter(
            (opp) =>
              opp.source_name === sr.name ||
              getHostname(opp.link) === sr.domain ||
              getHostname(opp.source_url) === sr.domain
          ).length;
          return { ...sr, opportunitiesFound: count };
        });

        send({
          type: "step",
          step: "done",
          message: `Found ${ranked.length} matching opportunities`,
        });

        send({
          type: "result",
          opportunities: ranked,
          sources: finalSources,
          meta: {
            today,
            totalExtracted: allExtracted.length,
            droppedExpired,
            totalReturned: ranked.length,
          },
        });
      } catch (err) {
        let friendlyMessage =
          "Something went wrong while scanning opportunities. Please try again.";
        if (err instanceof TinyFishError) {
          friendlyMessage = err.friendlyMessage;
        } else if (err instanceof GeminiError) {
          friendlyMessage = err.friendlyMessage;
        }
        console.error("[Radar] Pipeline error:", err);
        send({ type: "error", message: friendlyMessage });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
