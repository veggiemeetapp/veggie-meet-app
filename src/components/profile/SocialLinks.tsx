import { Instagram } from "lucide-react";
import { instagramUrl, tiktokUrl } from "@/lib/socials";
import { cn } from "@/lib/utils";

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M16.5 3c.3 2.3 1.7 3.9 4 4.1v3.1c-1.5 0-2.9-.5-4-1.3v6.3c0 3.2-2.6 5.8-5.8 5.8S4.9 18.4 4.9 15.2s2.6-5.8 5.8-5.8c.3 0 .6 0 .9.1v3.2a2.7 2.7 0 1 0 1.8 2.5V3h3.1z" />
    </svg>
  );
}

/** Instagram / TikTok chips under the name. Renders nothing without handles. */
export function SocialLinks({ instagram, tiktok, className }: { instagram: string | null; tiktok: string | null; className?: string }) {
  if (!instagram && !tiktok) return null;
  const chip = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-muted text-charcoal hover:bg-muted/70";
  return (
    <div className={cn("flex flex-wrap items-center justify-center gap-2", className)} data-testid="social-links">
      {instagram && (
        <a href={instagramUrl(instagram)} target="_blank" rel="noreferrer noopener" className={chip} aria-label={`Instagram @${instagram}`}>
          <Instagram className="w-3.5 h-3.5" aria-hidden />@{instagram}
        </a>
      )}
      {tiktok && (
        <a href={tiktokUrl(tiktok)} target="_blank" rel="noreferrer noopener" className={chip} aria-label={`TikTok @${tiktok}`}>
          <TikTokIcon className="w-3.5 h-3.5" />@{tiktok}
        </a>
      )}
    </div>
  );
}

export default SocialLinks;
