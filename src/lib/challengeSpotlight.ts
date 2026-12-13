/**
 * Explore spotlight (2026-12-10): when a city has an active Challenge the
 * member has not joined yet, Explore shows one animated popup for it. Tapping
 * opens the Challenge; closing remembers that Challenge per device so the
 * popup only comes back for a new one.
 */
import type { ChallengeSummary } from "@/lib/challenges";

const KEY_PREFIX = "vm:challenge-spotlight:";

function storageKey(profileId: string): string {
  return `${KEY_PREFIX}${profileId}`;
}

export function readDismissedSpotlights(profileId: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(profileId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

export function dismissSpotlight(profileId: string, challengeId: string): void {
  try {
    const next = readDismissedSpotlights(profileId);
    next.add(challengeId);
    // Keep the list short; only recent Challenges matter.
    localStorage.setItem(storageKey(profileId), JSON.stringify([...next].slice(-30)));
  } catch {
    /* storage unavailable (private mode, quota) — the popup simply returns next visit */
  }
}

/**
 * The Challenge worth shouting about: active, not joined, not completed and
 * not dismissed on this device. `active` arrives already ordered by the
 * backend (open ones first, starter before trails, newest first), so the
 * first match is the right one.
 */
export function pickSpotlightChallenge(
  active: readonly ChallengeSummary[] | undefined,
  dismissed: ReadonlySet<string>,
): ChallengeSummary | null {
  for (const c of active ?? []) {
    if (c.me.joined || c.me.completed_at) continue;
    if (dismissed.has(c.id)) continue;
    return c;
  }
  return null;
}

/** "Any 1 place · +20 pts · 31 joined" */
export function spotlightSummaryLine(c: ChallengeSummary): string {
  const scope = c.kind === "starter" ? "Any 1 place" : `${c.required_count} places`;
  const parts = [scope, `+${c.completion_points} pts`];
  if (c.participants_count > 0) parts.push(`${c.participants_count} joined`);
  return parts.join(" · ");
}
