export interface TinyFishSearchParams {
  query: string;
  location?: string;
  language?: string;
  after_date?: string;
  include_domains?: string[];
  exclude_domains?: string[];
  purpose?: string;
}

export interface TinyFishSearchResult {
  position: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TinyFishSearchResponse {
  query?: string;
  results: TinyFishSearchResult[];
  total_results?: number;
  page?: number;
}

export interface TinyFishFetchResultItem {
  url: string;
  final_url?: string;
  title?: string | null;
  text?: string | null;
  error?: string;
}

export interface TinyFishFetchErrorItem {
  url?: string;
  error?: string;
  message?: string;
}

export interface TinyFishFetchResponse {
  results: TinyFishFetchResultItem[];
  errors: TinyFishFetchErrorItem[];
}

export class TinyFishError extends Error {
  status: number;
  friendlyMessage: string;

  constructor(status: number, message: string) {
    super(message);
    this.name = "TinyFishError";
    this.status = status;
    this.friendlyMessage = mapTinyFishErrorMessage(status);
  }
}

export function mapTinyFishErrorMessage(status: number): string {
  switch (status) {
    case 401:
      return "Your API key looks wrong";
    case 402:
      return "Daily free limit reached";
    case 429:
      return "Too many requests, wait a minute";
    case 0:
      return "Couldn't reach TinyFish";
    default:
      return status >= 500
        ? "Couldn't reach TinyFish"
        : "Couldn't reach TinyFish";
  }
}

// Simple concurrency limiter (max 4 parallel TinyFish calls)
class ConcurrencyLimiter {
  private maxConcurrent: number;
  private active = 0;
  private queue: Array<() => void> = [];

  constructor(maxConcurrent: number) {
    this.maxConcurrent = maxConcurrent;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

const tinyFishLimiter = new ConcurrencyLimiter(4);

// 30-minute in-memory page cache (key = URL)
const CACHE_TTL_MS = 30 * 60 * 1000;
const pageCache = new Map<
  string,
  { item: TinyFishFetchResultItem; expiresAt: number }
>();

let hasLoggedFirstSearchRaw = false;

function getTinyFishApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key || key === "your_tinyfish_api_key_here") {
    throw new TinyFishError(401, "Missing TINYFISH_API_KEY");
  }
  return key;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTinyFishRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const execute = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      throw new TinyFishError(
        0,
        err instanceof Error ? err.message : "Network error reaching TinyFish"
      );
    } finally {
      clearTimeout(timer);
    }
  };

  return tinyFishLimiter.run(async () => {
    let res = await execute();
    if (res.status === 429) {
      console.warn("[TinyFish] 429 rate limit hit; retrying once after 3s...");
      await sleep(3000);
      res = await execute();
    }
    return res;
  });
}

function buildDomainParam(domains?: string[]): string | undefined {
  if (!domains || domains.length === 0) return undefined;
  const cleaned = Array.from(
    new Set(domains.map((d) => d.trim()).filter(Boolean))
  );
  // Keep well under the 1000-char combined TinySearch limit
  const joined: string[] = [];
  let len = 0;
  for (const d of cleaned) {
    const nextLen = len + (joined.length > 0 ? 1 : 0) + d.length;
    if (nextLen > 900) break;
    joined.push(d);
    len = nextLen;
  }
  return joined.length > 0 ? joined.join(",") : undefined;
}

export async function searchTinyFish(
  params: TinyFishSearchParams
): Promise<TinyFishSearchResponse> {
  const apiKey = getTinyFishApiKey();
  const url = new URL("https://api.search.tinyfish.ai");
  url.searchParams.set("query", params.query);
  url.searchParams.set("location", params.location ?? "IN");
  url.searchParams.set("language", params.language ?? "en");
  if (params.after_date) {
    url.searchParams.set("after_date", params.after_date);
  }
  if (params.purpose) {
    url.searchParams.set("purpose", params.purpose);
  }
  const inc = buildDomainParam(params.include_domains);
  if (inc) {
    url.searchParams.set("include_domains", inc);
  }
  const exc = buildDomainParam(params.exclude_domains);
  if (exc) {
    url.searchParams.set("exclude_domains", exc);
  }

  const res = await fetchWithTinyFishRetry(
    url.toString(),
    {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
      },
    },
    15_000
  );

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[TinyFish Search] HTTP ${res.status}:`, body.slice(0, 300));
    throw new TinyFishError(res.status, `TinyFish Search HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (!hasLoggedFirstSearchRaw) {
    hasLoggedFirstSearchRaw = true;
    console.log(
      "[TinyFish Search] Raw response of first call:",
      rawText.slice(0, 2000)
    );
  }

  const parsed = JSON.parse(rawText) as TinyFishSearchResponse;
  return {
    query: parsed.query ?? params.query,
    results: Array.isArray(parsed.results) ? parsed.results : [],
    total_results: parsed.total_results,
    page: parsed.page,
  };
}

export async function fetchTinyFishUrls(
  urls: string[],
  options?: { bypassCache?: boolean }
): Promise<{
  results: TinyFishFetchResultItem[];
  errors: TinyFishFetchErrorItem[];
}> {
  const apiKey = getTinyFishApiKey();
  const uniqueUrls = Array.from(new Set(urls.filter(Boolean)));
  const now = Date.now();

  const cachedResults: TinyFishFetchResultItem[] = [];
  const urlsToFetch: string[] = [];

  for (const u of uniqueUrls) {
    if (!options?.bypassCache) {
      const entry = pageCache.get(u);
      if (entry && entry.expiresAt > now) {
        cachedResults.push(entry.item);
        continue;
      }
    }
    urlsToFetch.push(u);
  }

  if (cachedResults.length > 0) {
    console.log(
      `[TinyFish Fetch] Cache hit for ${cachedResults.length} URL(s); fetching ${urlsToFetch.length} URL(s)`
    );
  }

  const freshResults: TinyFishFetchResultItem[] = [];
  const allErrors: TinyFishFetchErrorItem[] = [];

  // Batch into groups of max 10 URLs per call
  const batches: string[][] = [];
  for (let i = 0; i < urlsToFetch.length; i += 10) {
    batches.push(urlsToFetch.slice(i, i + 10));
  }

  await Promise.all(
    batches.map(async (batch) => {
      try {
        const res = await fetchWithTinyFishRetry(
          "https://api.fetch.tinyfish.ai",
          {
            method: "POST",
            headers: {
              "X-API-Key": apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ urls: batch }),
          },
          150_000
        );

        if (!res.ok) {
          const body = await res.text().catch(() => "");
          console.error(
            `[TinyFish Fetch] Batch HTTP ${res.status}:`,
            body.slice(0, 300)
          );
          if (res.status === 401 || res.status === 402 || res.status === 429) {
            throw new TinyFishError(
              res.status,
              `TinyFish Fetch HTTP ${res.status}`
            );
          }
          for (const failedUrl of batch) {
            allErrors.push({ url: failedUrl, error: `HTTP ${res.status}` });
          }
          return;
        }

        const data = (await res.json()) as Partial<TinyFishFetchResponse>;
        const items = Array.isArray(data.results) ? data.results : [];
        const errors = Array.isArray(data.errors) ? data.errors : [];

        for (const item of items) {
          if (item && item.url) {
            freshResults.push(item);
            pageCache.set(item.url, {
              item,
              expiresAt: Date.now() + CACHE_TTL_MS,
            });
          }
        }
        for (const errItem of errors) {
          allErrors.push(errItem);
        }
      } catch (err) {
        if (err instanceof TinyFishError && [401, 402, 429].includes(err.status)) {
          throw err;
        }
        for (const failedUrl of batch) {
          allErrors.push({
            url: failedUrl,
            error: err instanceof Error ? err.message : "Fetch failed",
          });
        }
      }
    })
  );

  return {
    results: [...cachedResults, ...freshResults],
    errors: allErrors,
  };
}
