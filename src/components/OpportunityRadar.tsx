"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Loader2,
  MapPin,
  Moon,
  Radar,
  Sparkles,
  Sun,
  Trophy,
  UserCheck,
} from "lucide-react";
import {
  OPPORTUNITY_CATEGORIES,
  TRUSTED_SOURCES,
  type OpportunityCategory,
} from "@/config/sources";
import type {
  OpportunityItem,
  OpportunityType,
  PageProgress,
  PipelineStepId,
  RadarSSEEvent,
  SourceReport,
  StudentUnderstanding,
} from "@/lib/types";

const STEP_ORDER: Array<{ id: PipelineStepId; label: string }> = [
  { id: "understand", label: "Understanding you" },
  { id: "search", label: "Searching trusted sites" },
  { id: "fetch", label: "Reading pages" },
  { id: "match", label: "Matching" },
  { id: "done", label: "Done" },
];

const EXAMPLES = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML internship, remote or Bengaluru, or AI hackathons",
    profile:
      "3rd year B.Tech CSE student in Pune. Skills: Python, PyTorch, scikit-learn, FastAPI, LangChain. Interested in applied ML and NLP.",
    categories: ["Internships", "Hackathons"] as OpportunityCategory[],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly hackathons in web development with prizes",
    profile:
      "2nd year BCA student in Delhi. Skills: HTML, CSS, JavaScript, React, Next.js, Tailwind CSS. Looking for online or Delhi NCR hackathons.",
    categories: ["Hackathons"] as OpportunityCategory[],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Scholarships and fellowships for B.Tech engineering students",
    profile:
      "1st year B.Tech ECE student in Chennai. Good academic record, interested in Merit-cum-Means scholarships and summer research fellowships.",
    categories: ["Scholarships", "Fellowships"] as OpportunityCategory[],
  },
];

const TYPE_BADGE_STYLES: Record<OpportunityType, string> = {
  Internship:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  Hackathon:
    "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800",
  Competition:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  Fellowship:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  "Open Source":
    "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800",
};

const ALL_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

function isClosingWithin7Days(
  deadlineIso: string | null,
  todayStr: string
): boolean {
  if (!deadlineIso) return false;
  const today = new Date(`${todayStr}T00:00:00Z`).getTime();
  const deadline = new Date(`${deadlineIso}T00:00:00Z`).getTime();
  const diffDays = (deadline - today) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= 7;
}

export default function OpportunityRadar() {
  const [darkMode, setDarkMode] = useState(false);

  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<
    OpportunityCategory[]
  >([]);

  const [isLoading, setIsLoading] = useState(false);
  const [activeStep, setActiveStep] = useState<PipelineStepId | null>(null);
  const [stepMessage, setStepMessage] = useState("");
  const [understanding, setUnderstanding] =
    useState<StudentUnderstanding | null>(null);
  const [pages, setPages] = useState<PageProgress[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [todayDate, setTodayDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );

  const [sources, setSources] = useState<SourceReport[]>(() =>
    TRUSTED_SOURCES.map((s) => ({
      ...s,
      status: "unused",
      opportunitiesFound: 0,
    }))
  );
  const [sourcesOpen, setSourcesOpen] = useState(false);

  // Filters
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"fit" | "deadline">("fit");

  useEffect(() => {
    const prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches;
    setDarkMode(prefersDark);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  function toggleCategory(cat: OpportunityCategory | "All") {
    if (cat === "All") {
      setSelectedCategories([]);
      return;
    }
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  }

  function applyExample(example: (typeof EXAMPLES)[number]) {
    setLookingFor(example.lookingFor);
    setProfile(example.profile);
    setSelectedCategories(example.categories);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!lookingFor.trim() || isLoading) return;

    setIsLoading(true);
    setHasSearched(true);
    setErrorMessage(null);
    setActiveStep("understand");
    setStepMessage("Starting Opportunity Radar...");
    setUnderstanding(null);
    setPages([]);
    setOpportunities([]);
    setTypeFilter("All");
    setClosingSoonOnly(false);
    setSources(
      TRUSTED_SOURCES.map((s) => ({
        ...s,
        status: "unused",
        opportunitiesFound: 0,
      }))
    );

    try {
      const response = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor,
          profile,
          categories: selectedCategories,
        }),
      });

      if (!response.ok || !response.body) {
        setErrorMessage("Couldn't reach Opportunity Radar. Please try again.");
        setIsLoading(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;
          const jsonStr = line.slice(6);
          let event: RadarSSEEvent;
          try {
            event = JSON.parse(jsonStr) as RadarSSEEvent;
          } catch {
            continue;
          }

          if (event.type === "step") {
            setActiveStep(event.step);
            setStepMessage(event.message);
          } else if (event.type === "understanding") {
            setUnderstanding(event.data);
          } else if (event.type === "pages") {
            setPages(event.pages);
          } else if (event.type === "source_status") {
            setSources(event.sources);
          } else if (event.type === "result") {
            setOpportunities(event.opportunities);
            setSources(event.sources);
            setTodayDate(event.meta.today);
          } else if (event.type === "error") {
            setErrorMessage(event.message);
          }
        }
      }
    } catch {
      setErrorMessage("Couldn't reach TinyFish");
    } finally {
      setIsLoading(false);
    }
  }

  const filteredOpportunities = useMemo(() => {
    let list = [...opportunities];
    if (typeFilter !== "All") {
      list = list.filter((o) => o.type === typeFilter);
    }
    if (closingSoonOnly) {
      list = list.filter((o) => isClosingWithin7Days(o.deadline_iso, todayDate));
    }
    if (sortBy === "deadline") {
      list.sort((a, b) => {
        if (a.deadline_iso && b.deadline_iso) {
          return a.deadline_iso.localeCompare(b.deadline_iso);
        }
        if (a.deadline_iso) return -1;
        if (b.deadline_iso) return 1;
        return b.fit_score - a.fit_score;
      });
    } else {
      list.sort((a, b) => b.fit_score - a.fit_score);
    }
    return list;
  }, [opportunities, typeFilter, closingSoonOnly, sortBy, todayDate]);

  const activeStepIndex = activeStep
    ? STEP_ORDER.findIndex((s) => s.id === activeStep)
    : -1;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Nav */}
      <header className="border-b border-slate-200/80 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Radar className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight">
              Opportunity Radar
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle dark mode"
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {darkMode ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {/* Hero */}
        <section className="mx-auto max-w-3xl text-center">
          <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 dark:border-indigo-800/80 dark:bg-indigo-950/60 dark:text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" />
            Built for Indian college students
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 sm:text-5xl dark:text-white">
            Opportunity Radar
          </h1>
          <p className="mt-3 text-base text-slate-600 sm:text-lg dark:text-slate-400">
            Live opportunities from 20 trusted sources, matched to you
          </p>
        </section>

        {/* Search Form */}
        <section className="mx-auto mt-8 max-w-3xl">
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="space-y-5">
              <div>
                <label
                  htmlFor="looking-for"
                  className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
                >
                  What are you looking for?
                </label>
                <input
                  id="looking-for"
                  type="text"
                  required
                  value={lookingFor}
                  onChange={(e) => setLookingFor(e.target.value)}
                  placeholder="e.g. paid ML internship, remote, or AI hackathons"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="about-you"
                  className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
                >
                  About you
                </label>
                <textarea
                  id="about-you"
                  rows={3}
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  placeholder="Course, year, college/city, skills, interests (e.g. 3rd year B.Tech CSE in Bengaluru, Python, React, interested in AI)"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              {/* Category Chips */}
              <div>
                <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Categories
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => toggleCategory("All")}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      selectedCategories.length === 0
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    }`}
                  >
                    All (AI decides)
                  </button>
                  {OPPORTUNITY_CATEGORIES.map((cat) => {
                    const active = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Example Buttons */}
              <div className="pt-1">
                <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
                  Try an example:
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex.label}
                      type="button"
                      onClick={() => applyExample(ex)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/60 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40"
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || !lookingFor.trim()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Scanning live opportunities...
                  </>
                ) : (
                  <>
                    <Compass className="h-5 w-5" />
                    Find opportunities
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Live Progress Tracker */}
        {(isLoading || activeStep) && (
          <section className="mx-auto mt-8 max-w-4xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {STEP_ORDER.map((step, idx) => {
                const isDone =
                  activeStep === "done" || idx < activeStepIndex;
                const isCurrent =
                  activeStep !== "done" && idx === activeStepIndex;
                return (
                  <div
                    key={step.id}
                    className="flex items-center gap-2 text-xs sm:text-sm"
                  >
                    <div
                      className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs font-semibold ${
                        isDone
                          ? "border-emerald-500 bg-emerald-500 text-white"
                          : isCurrent
                            ? "border-indigo-600 bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300"
                            : "border-slate-300 text-slate-400 dark:border-slate-700"
                      }`}
                    >
                      {isDone ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : isCurrent ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        idx + 1
                      )}
                    </div>
                    <span
                      className={
                        isDone || isCurrent
                          ? "font-medium text-slate-900 dark:text-slate-100"
                          : "text-slate-400 dark:text-slate-500"
                      }
                    >
                      {step.label}
                    </span>
                  </div>
                );
              })}
            </div>

            {stepMessage && (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                {stepMessage}
              </p>
            )}

            {/* Extracted Keywords */}
            {understanding && understanding.keywords.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Understood keywords:
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {understanding.keywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Page Reading Pills */}
            {pages.length > 0 && (
              <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Pages ({pages.length}):
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {pages.map((p) => (
                    <span
                      key={p.url}
                      title={p.url}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        p.status === "ok"
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : p.status === "thin"
                            ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                            : p.status === "failed"
                              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                              : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {p.status === "reading" && (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      )}
                      {p.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Friendly Error Banner */}
        {errorMessage && (
          <section className="mx-auto mt-6 max-w-4xl rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          </section>
        )}

        {/* Results & Filters */}
        {hasSearched && !isLoading && !errorMessage && (
          <section className="mt-8">
            <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTypeFilter("All")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    typeFilter === "All"
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All ({opportunities.length})
                </button>
                {ALL_TYPES.map((t) => {
                  const count = opportunities.filter((o) => o.type === t).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        typeFilter === t
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {t} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={closingSoonOnly}
                    onChange={(e) => setClosingSoonOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Closing soon (7d)
                </label>

                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as "fit" | "deadline")
                  }
                  aria-label="Sort opportunities"
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <option value="fit">Sort: Best match</option>
                  <option value="deadline">Sort: Deadline</option>
                </select>
              </div>
            </div>

            {filteredOpportunities.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <p className="text-base font-semibold text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched your filters.
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Try broadening your keywords, selecting &ldquo;All&rdquo;
                  categories, or clearing the &ldquo;Closing soon&rdquo; filter.
                </p>
              </div>
            ) : (
              <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((opp, idx) => {
                  const urgent = isClosingWithin7Days(
                    opp.deadline_iso,
                    todayDate
                  );
                  const scoreColor =
                    opp.fit_score >= 8
                      ? "bg-emerald-50 text-emerald-700 ring-emerald-500/30 dark:bg-emerald-950/60 dark:text-emerald-300"
                      : opp.fit_score >= 5
                        ? "bg-amber-50 text-amber-700 ring-amber-500/30 dark:bg-amber-950/60 dark:text-amber-300"
                        : "bg-slate-100 text-slate-600 ring-slate-400/30 dark:bg-slate-800 dark:text-slate-400";

                  return (
                    <article
                      key={`${opp.link}-${idx}`}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                              TYPE_BADGE_STYLES[opp.type]
                            }`}
                          >
                            {opp.type}
                          </span>

                          <div
                            title={`Fit score: ${opp.fit_score}/10`}
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ring-2 ${scoreColor}`}
                          >
                            {opp.fit_score}
                          </div>
                        </div>

                        <h3 className="mt-3 text-base font-bold leading-snug text-slate-900 dark:text-white">
                          {opp.title}
                        </h3>
                        <p className="mt-0.5 text-sm font-medium text-slate-600 dark:text-slate-400">
                          {opp.organization}
                        </p>

                        <div className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                          <div className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span>
                              {opp.mode}
                              {opp.location ? ` · ${opp.location}` : ""}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {urgent ? (
                              <Clock className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                            ) : (
                              <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            )}
                            <span
                              className={
                                urgent
                                  ? "font-semibold text-rose-600 dark:text-rose-400"
                                  : opp.deadline_iso === null
                                    ? "text-slate-400 dark:text-slate-500"
                                    : ""
                              }
                            >
                              {opp.deadline_iso
                                ? `${opp.deadline_text} (${opp.deadline_iso})`
                                : "Deadline not listed - check link"}
                            </span>
                          </div>

                          {opp.stipend_or_prize && (
                            <div className="flex items-center gap-1.5">
                              <Trophy className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {opp.stipend_or_prize}
                              </span>
                            </div>
                          )}

                          <div className="flex items-start gap-1.5">
                            <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span>{opp.eligibility}</span>
                          </div>
                        </div>

                        <p className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs italic text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
                          &ldquo;{opp.why_it_fits}&rdquo;
                        </p>

                        {opp.keyword_matches.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1">
                            {opp.keyword_matches.slice(0, 5).map((kw) => (
                              <span
                                key={kw}
                                className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          via {opp.source_name}
                        </span>
                        <a
                          href={opp.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
                        >
                          Apply / View
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <section className="mt-10 rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setSourcesOpen((o) => !o)}
            className="flex w-full items-center justify-between px-5 py-4 text-left"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Sources ({sources.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Status of all 20 trusted Indian and global student portals
              </p>
            </div>
            {sourcesOpen ? (
              <ChevronUp className="h-5 w-5 text-slate-400" />
            ) : (
              <ChevronDown className="h-5 w-5 text-slate-400" />
            )}
          </button>

          {sourcesOpen && (
            <div className="grid grid-cols-1 gap-2.5 border-t border-slate-100 p-5 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
              {sources.map((s) => {
                const dotColor =
                  s.status === "ok"
                    ? "bg-emerald-500"
                    : s.status === "thin"
                      ? "bg-amber-500"
                      : s.status === "failed"
                        ? "bg-rose-500"
                        : "bg-slate-300 dark:bg-slate-600";

                return (
                  <div
                    key={s.name}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`}
                        title={s.status}
                      />
                      <div className="truncate">
                        <a
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-slate-800 hover:underline dark:text-slate-200"
                        >
                          {s.name}
                        </a>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.category}
                        </div>
                      </div>
                    </div>
                    <span className="ml-2 shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-2xs dark:bg-slate-900 dark:text-slate-300">
                      {s.opportunitiesFound}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
