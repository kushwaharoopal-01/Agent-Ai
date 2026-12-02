import { GoogleGenAI } from "@google/genai";
import {
  OPPORTUNITY_CATEGORIES,
  type OpportunityCategory,
} from "@/config/sources";
import type { TinyFishSearchResult } from "./tinyfish";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
  StudentUnderstanding,
} from "./types";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_OPENROUTER_MODEL = "openrouter/free";

export class GeminiError extends Error {
  friendlyMessage: string;

  constructor(message: string, friendlyMessage: string) {
    super(message);
    this.name = "GeminiError";
    this.friendlyMessage = friendlyMessage;
  }
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    // Strip markdown code fences if present
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      // Try extracting the first JSON array or object
      const firstBracket = cleaned.indexOf("[");
      const firstBrace = cleaned.indexOf("{");
      const start =
        firstBracket === -1
          ? firstBrace
          : firstBrace === -1
            ? firstBracket
            : Math.min(firstBracket, firstBrace);
      const end = Math.max(cleaned.lastIndexOf("]"), cleaned.lastIndexOf("}"));
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1)) as T;
        } catch {
          return fallback;
        }
      }
      return fallback;
    }
  }
}

async function generateJsonWithOpenRouter<T>(
  prompt: string,
  fallback: T,
  apiKey: string
): Promise<T> {
  const model = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;

  const callOpenRouter = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      return await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "http://localhost:3000",
          "X-Title": "Opportunity Radar",
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                "You are a strict JSON API. Respond with ONLY valid JSON matching the requested schema. Do not include markdown fences or any explanation.",
            },
            {
              role: "user",
              content: prompt,
            },
          ],
          temperature: 0.2,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      throw new GeminiError(
        err instanceof Error ? err.message : "Network error reaching OpenRouter",
        "Couldn't reach OpenRouter AI"
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await callOpenRouter();
  if (res.status === 429) {
    console.warn("[OpenRouter] 429 rate limit hit; retrying once after 2s...");
    await new Promise((r) => setTimeout(r, 2000));
    res = await callOpenRouter();
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[OpenRouter] HTTP ${res.status}:`, body.slice(0, 300));
    if (res.status === 401 || res.status === 403) {
      throw new GeminiError(
        `OpenRouter HTTP ${res.status}`,
        "Your OpenRouter API key looks wrong"
      );
    }
    if (res.status === 402) {
      throw new GeminiError(
        `OpenRouter HTTP ${res.status}`,
        "OpenRouter credit limit reached"
      );
    }
    if (res.status === 429) {
      throw new GeminiError(
        `OpenRouter HTTP ${res.status}`,
        "Too many AI requests, wait a minute"
      );
    }
    throw new GeminiError(
      `OpenRouter HTTP ${res.status}`,
      "Couldn't reach OpenRouter AI"
    );
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  if (!text) return fallback;
  return parseJsonSafe<T>(text, fallback);
}

async function generateJson<T>(prompt: string, fallback: T): Promise<T> {
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey && openRouterKey !== "your_openrouter_api_key_here") {
    return generateJsonWithOpenRouter<T>(prompt, fallback, openRouterKey);
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey || geminiKey === "your_gemini_api_key_here") {
    throw new GeminiError(
      "Missing OPENROUTER_API_KEY or GEMINI_API_KEY",
      "Your AI API key looks wrong or is missing"
    );
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({ apiKey: geminiKey });

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    });
    const text = response.text ?? "";
    if (!text) return fallback;
    return parseJsonSafe<T>(text, fallback);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("401") || msg.includes("API_KEY_INVALID") || msg.includes("API key")) {
      throw new GeminiError(msg, "Your Gemini API key looks wrong");
    }
    if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
      throw new GeminiError(msg, "Too many Gemini requests, wait a minute");
    }
    throw new GeminiError(msg, "Couldn't reach Gemini AI");
  }
}

export async function understandStudent(input: {
  lookingFor: string;
  profile: string;
  selectedCategories: OpportunityCategory[];
  today: string;
}): Promise<StudentUnderstanding> {
  const categoryHint =
    input.selectedCategories.length > 0
      ? `The student explicitly selected these categories: ${input.selectedCategories.join(", ")}. Only choose from these.`
      : `Choose 1 to 4 most relevant categories from: ${OPPORTUNITY_CATEGORIES.join(", ")}.`;

  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date: ${input.today}

Student request ("What are you looking for?"):
${input.lookingFor}

Student profile ("About you"):
${input.profile}

${categoryHint}

Return a JSON object with exact keys:
{
  "categories": string[], // from: ${OPPORTUNITY_CATEGORIES.join(", ")}
  "keywords": string[], // 5-8 specific keywords e.g. "machine learning", "NLP", "Python", "stipend"
  "skills": string[], // technical or domain skills extracted from profile/request
  "level": string, // one of: "1st year", "2nd year", "3rd year", "final year", "graduate"
  "location_preference": string, // "remote", "<city>", or "any"
  "search_queries": string[] // 5 short, specific search queries combining keywords with opportunity words like "internship apply", "hackathon registration open", "scholarship 2026-27 last date", "fellowship 2027 apply"
}`;

  const fallback: StudentUnderstanding = {
    categories:
      input.selectedCategories.length > 0
        ? input.selectedCategories
        : ["Internships", "Hackathons"],
    keywords: input.lookingFor
      .split(/[\s,]+/)
      .filter((w) => w.length > 2)
      .slice(0, 6),
    skills: [],
    level: "3rd year",
    location_preference: "any",
    search_queries: [
      `${input.lookingFor} India apply`,
      `${input.lookingFor} hackathon registration open`,
    ],
  };

  const parsed = await generateJson<Partial<StudentUnderstanding>>(
    prompt,
    fallback
  );

  const validCats = (parsed.categories ?? []).filter((c): c is OpportunityCategory =>
    OPPORTUNITY_CATEGORIES.includes(c as OpportunityCategory)
  );

  const finalCategories =
    input.selectedCategories.length > 0
      ? input.selectedCategories
      : validCats.length > 0
        ? validCats
        : fallback.categories;

  return {
    categories: finalCategories,
    keywords: Array.isArray(parsed.keywords)
      ? parsed.keywords.slice(0, 8).map(String)
      : fallback.keywords,
    skills: Array.isArray(parsed.skills) ? parsed.skills.map(String) : [],
    level: typeof parsed.level === "string" && parsed.level ? parsed.level : "3rd year",
    location_preference:
      typeof parsed.location_preference === "string" && parsed.location_preference
        ? parsed.location_preference
        : "any",
    search_queries:
      Array.isArray(parsed.search_queries) && parsed.search_queries.length > 0
        ? parsed.search_queries.slice(0, 5).map(String)
        : fallback.search_queries,
  };
}

export async function triageSearchResults(input: {
  results: TinyFishSearchResult[];
  keywords: string[];
  today: string;
}): Promise<Array<{ url: string; reason: string }>> {
  if (input.results.length === 0) return [];

  const compactResults = input.results.slice(0, 40).map((r) => ({
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `You are triaging web search results for an Indian college student looking for CURRENTLY OPEN opportunities.
Today's date: ${input.today}
Student keywords: ${input.keywords.join(", ")}

Search results:
${JSON.stringify(compactResults, null, 2)}

Pick up to 8 most promising URLs that look like a SPECIFIC opportunity page or a live listing page.
Reject listicles ("top 10", "best", "how to", "tips"), news recaps, winners/results pages, and anything clearly past its date.
Return a JSON array of objects: [{ "url": string, "reason": string }]`;

  const parsed = await generateJson<Array<{ url?: string; reason?: string }>>(
    prompt,
    []
  );

  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((item) => typeof item?.url === "string" && item.url.startsWith("http"))
    .slice(0, 8)
    .map((item) => ({
      url: item.url as string,
      reason: typeof item.reason === "string" ? item.reason : "Promising opportunity page",
    }));
}

const VALID_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

const VALID_MODES: OpportunityMode[] = [
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
];

export async function extractAndMatchOpportunities(input: {
  pageText: string;
  pageUrl: string;
  sourceName: string;
  today: string;
  keywords: string[];
  profile: string;
  lookingFor: string;
}): Promise<OpportunityItem[]> {
  const truncatedText = input.pageText.slice(0, 20_000);

  const prompt = `Today's date: ${input.today}
Source: ${input.sourceName}
Page URL: ${input.pageUrl}

Student is looking for: ${input.lookingFor}
Student profile: ${input.profile}
Target keywords: ${input.keywords.join(", ")}

Extract ONLY real, specific opportunities that are currently open or upcoming as of today. Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array. NEVER invent or guess deadlines.
Return a JSON array, max 10 items:
[{
  "title": string,
  "organization": string,
  "type": "Internship" | "Hackathon" | "Competition" | "Scholarship" | "Fellowship" | "Open Source",
  "mode": "Online" | "In-person" | "Hybrid" | "Remote" | "Unknown",
  "location": string,
  "deadline_text": string,
  "deadline_iso": "YYYY-MM-DD" or null,
  "eligibility": string (one line),
  "stipend_or_prize": string or null,
  "link": string (the specific opportunity URL if present in the page, otherwise the page URL),
  "evidence": string (short quote from the page showing the deadline or open status),
  "keyword_matches": string[] (which user keywords it matches),
  "fit_score": number (1-10, based on keywords, skills, level, location),
  "why_it_fits": string (one sentence written directly to the student)
}]

Page text:
${truncatedText}`;

  const rawItems = await generateJson<Array<Record<string, unknown>>>(
    prompt,
    []
  );

  if (!Array.isArray(rawItems)) return [];

  return rawItems
    .slice(0, 10)
    .filter((item) => item && typeof item.title === "string" && item.title.trim())
    .map((item) => {
      const rawType = String(item.type ?? "");
      const type: OpportunityType = VALID_TYPES.includes(rawType as OpportunityType)
        ? (rawType as OpportunityType)
        : "Competition";

      const rawMode = String(item.mode ?? "");
      const mode: OpportunityMode = VALID_MODES.includes(rawMode as OpportunityMode)
        ? (rawMode as OpportunityMode)
        : "Unknown";

      const rawScore = Number(item.fit_score);
      const fit_score = Number.isFinite(rawScore)
        ? Math.max(1, Math.min(10, Math.round(rawScore)))
        : 5;

      const rawDeadlineIso =
        typeof item.deadline_iso === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(item.deadline_iso.trim())
          ? item.deadline_iso.trim()
          : null;

      const rawLink =
        typeof item.link === "string" && item.link.startsWith("http")
          ? item.link.trim()
          : input.pageUrl;

      return {
        title: String(item.title).trim(),
        organization:
          typeof item.organization === "string" && item.organization.trim()
            ? item.organization.trim()
            : input.sourceName,
        type,
        mode,
        location:
          typeof item.location === "string" && item.location.trim()
            ? item.location.trim()
            : "India / Online",
        deadline_text:
          typeof item.deadline_text === "string" && item.deadline_text.trim()
            ? item.deadline_text.trim()
            : "Not listed",
        deadline_iso: rawDeadlineIso,
        eligibility:
          typeof item.eligibility === "string" && item.eligibility.trim()
            ? item.eligibility.trim()
            : "See opportunity page",
        stipend_or_prize:
          typeof item.stipend_or_prize === "string" && item.stipend_or_prize.trim()
            ? item.stipend_or_prize.trim()
            : null,
        link: rawLink,
        evidence:
          typeof item.evidence === "string" ? item.evidence.trim() : "",
        keyword_matches: Array.isArray(item.keyword_matches)
          ? item.keyword_matches.map(String).filter(Boolean)
          : [],
        fit_score,
        why_it_fits:
          typeof item.why_it_fits === "string" && item.why_it_fits.trim()
            ? item.why_it_fits.trim()
            : "Matches your profile and search interests.",
        source_name: input.sourceName,
        source_url: input.pageUrl,
      };
    });
}
