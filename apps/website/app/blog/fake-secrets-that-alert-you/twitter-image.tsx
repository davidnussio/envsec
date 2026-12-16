import { renderPostOGImage } from "@/components/blog/post-og-image";

export const alt =
  "Fake secrets that tell you when someone reads them: decoy contexts in envsec";
export const size = { height: 630, width: 1200 };
export const contentType = "image/png";

export default function TwitterImage() {
  return renderPostOGImage({
    stat: "1 decoy",
    statLabel: "that nobody has a reason to read",
    title: "Fake secrets that tell you when someone reads them",
  });
}
