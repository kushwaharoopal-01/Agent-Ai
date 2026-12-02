# Opportunity Radar

**Opportunity Radar** helps Indian college students find **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

It combines **TinyFish** (Search + Fetch APIs) to gather and read live pages from 20 trusted student portals across India and globally, and **Google Gemini** (`@google/genai` with structured JSON output) to understand the student's request, triage search results, and extract/score only active opportunities. All API calls run strictly on the server via a streaming `POST /api/radar` Server-Sent Events (SSE) endpoint.

---

## Setup in 4 Steps

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Add your API keys to `.env.local`**

   Copy `.env.example` to `.env.local` and fill in your keys:

   ```bash
   cp .env.example .env.local
   ```

   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```

3. **Test all 20 trusted sources**

   ```bash
   npm run test:sources
   ```

   This fetches all 20 configured portals with TinyFish Fetch and prints a summary table showing status (`OK`, `THIN`, or `FAILED`), character counts, and a 120-character text preview.

4. **Start the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Adding or Removing Sources

All 20 trusted portals live in [`config/sources.ts`](./config/sources.ts). Each entry has:

```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons",
  jsHeavy: false,
}
```

- To **add** a source, append a new object to `TRUSTED_SOURCES` using one of the 6 categories: `"Internships"`, `"Hackathons"`, `"Competitions"`, `"Scholarships"`, `"Fellowships"`, or `"Open Source"`.
- To **remove** a source, delete its object from `TRUSTED_SOURCES`.
- Run `npm run test:sources` afterward to verify how TinyFish Fetch reads the updated list.

> **Note on `jsHeavy` sources:** Some portals marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) render most of their listings client-side with JavaScript and may return thin text (`< 500` characters) with TinyFish Fetch. These are prime candidates for upgrading to the **TinyFish Agent API** (`/v1/automation/run-sse`) in a future version.
