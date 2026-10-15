// A line on the Client page under the Business Profile categories: which category Google shows the client under on each service's
// searches, and a category most rivals show there that it does not list. Free, from the Google Maps checks; evidence, never a decision.
// The searches, one by one, are on Competitors → Business profiles → Shown as.

import type { Project } from "@/lib/db";
import { useCategoryBySearch } from "@/lib/gbp/useCategoryBySearch";
import type { ServiceCategoryRow } from "@/lib/gbp/categoryBySearch";

const shownText = (s: ServiceCategoryRow) => `${s.shown.map((x) => x.category).join(" or ")} on ${s.service} searches`;

export function CategoryLine({ project }: { project: Project }) {
  const { data } = useCategoryBySearch(project);
  const shown = (data?.services ?? []).filter((s) => s.read > 0 && s.shown.length);
  if (!shown.length) return null;
  const gaps = shown.flatMap((s) => s.gaps.filter((g) => g.fitsService !== false).slice(0, 1).map((g) => ({ s, g })));
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        Google shows you as <span className="font-medium text-foreground">{shown.map(shownText).join(", ")}</span>.
        {gaps.length > 0 && (
          <>
            {" "}
            Rivals use{" "}
            <span className="font-medium text-foreground">
              {gaps.map(({ s, g }) => `${g.category} for ${s.service} (${g.best.count} of the top ${g.best.of})`).join(", ")}
            </span>{" "}
            and {data?.listKnown ? "you don't list it" : "it is not among the categories we can see on your listing"}.
          </>
        )}
      </p>
      <p>Read from your newest Google Maps checks, for you to weigh; RankLens changes nothing on your profile. The searches are on Competitors → Business profiles → Shown as.</p>
    </div>
  );
}
