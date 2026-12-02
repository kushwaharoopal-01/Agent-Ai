import type { OpportunityCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface StudentUnderstanding {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface OpportunityItem {
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
  source_url: string;
}

export type SourceStatus = "ok" | "thin" | "failed" | "unused";

export interface SourceReport {
  name: string;
  url: string;
  domain: string;
  category: OpportunityCategory;
  jsHeavy: boolean;
  status: SourceStatus;
  opportunitiesFound: number;
  chars?: number;
}

export type PipelineStepId =
  | "understand"
  | "search"
  | "fetch"
  | "match"
  | "done";

export interface PageProgress {
  url: string;
  label: string;
  status: "reading" | "ok" | "thin" | "failed";
}

export type RadarSSEEvent =
  | {
      type: "step";
      step: PipelineStepId;
      message: string;
    }
  | {
      type: "understanding";
      data: StudentUnderstanding;
    }
  | {
      type: "pages";
      pages: PageProgress[];
    }
  | {
      type: "source_status";
      sources: SourceReport[];
    }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceReport[];
      meta: {
        today: string;
        totalExtracted: number;
        droppedExpired: number;
        totalReturned: number;
      };
    }
  | {
      type: "error";
      message: string;
    };
