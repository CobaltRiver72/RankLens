// Local → Vs the top 3: the client's Google Business Profile against the 3 businesses that hold the top of Google Maps on its main keywords: reviews,
// posts and photos, what their profiles have that yours lacks, and the reviews Google shows from other sites. One card style, one section after another.

import type { Project } from "@/lib/db";
import { OtherSites } from "@/views/gbp/OtherSites";
import { PostsPhotos } from "@/views/gbp/PostsPhotos";
import { ProfileChecklist } from "@/views/gbp/ProfileChecklist";
import { ReviewRace } from "@/views/gbp/ReviewRace";

export function Top3({ project }: { project: Project }) {
  return (
    <div className="space-y-8">
      <ReviewRace project={project} />
      <PostsPhotos project={project} />
      <ProfileChecklist project={project} />
      <OtherSites project={project} />
    </div>
  );
}
