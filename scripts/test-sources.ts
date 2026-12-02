import "dotenv/config";
import dotenv from "dotenv";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFishUrls, TinyFishError } from "../src/lib/tinyfish";

// Also load .env.local if present
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

async function main() {
  console.log(
    `Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`
  );

  const urls = TRUSTED_SOURCES.map((s) => s.url);

  try {
    const { results, errors } = await fetchTinyFishUrls(urls, {
      bypassCache: true,
    });

    const resultByUrl = new Map(results.map((r) => [r.url, r]));
    const errorByUrl = new Map(
      errors.filter((e) => e.url).map((e) => [e.url as string, e.error ?? e.message ?? "failed"])
    );

    const rows = TRUSTED_SOURCES.map((source) => {
      const res = resultByUrl.get(source.url);
      const err = errorByUrl.get(source.url);
      const text = (res?.text ?? "").replace(/\s+/g, " ").trim();
      const chars = res?.text?.length ?? 0;

      let status = "FAILED";
      if (res) {
        status = chars >= 500 ? "OK" : "THIN";
      } else if (err) {
        status = `FAILED (${err.slice(0, 20)})`;
      }

      return {
        Name: source.name,
        Category: source.category,
        jsHeavy: source.jsHeavy ? "yes" : "no",
        Status: status,
        Chars: chars,
        Preview: text ? text.slice(0, 120) : "(no text returned)",
      };
    });

    console.table(rows);

    const okCount = rows.filter((r) => r.Status === "OK").length;
    const thinCount = rows.filter((r) => r.Status === "THIN").length;
    const failedCount = rows.length - okCount - thinCount;
    console.log(
      `\nSummary: ${okCount} OK, ${thinCount} THIN (<500 chars), ${failedCount} FAILED`
    );
  } catch (err) {
    if (err instanceof TinyFishError) {
      console.error(`TinyFish error (${err.status}): ${err.friendlyMessage}`);
    } else {
      console.error("Unexpected error:", err);
    }
    process.exit(1);
  }
}

main();
