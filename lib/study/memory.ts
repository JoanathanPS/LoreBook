import type { SupabaseClient } from "@supabase/supabase-js";
import type { Station } from "./line-map";
import { memoryState, type MemoryState } from "@/lib/srs/decay";

/**
 * Memory state per Line map station: decay since the last check, tightened
 * by any flashcard decks linked to the station or its stops (concept_links).
 */
export async function loadMemory(
  supabase: SupabaseClient,
  userId: string,
  stations: Station[],
): Promise<Record<string, MemoryState>> {
  const ids = stations.flatMap((s) => [s.id, ...s.stops.map((x) => x.id)]);
  const stationOf = new Map<string, string>();
  for (const s of stations) {
    stationOf.set(s.id, s.id);
    for (const x of s.stops) stationOf.set(x.id, s.id);
  }

  const cards = new Map<string, { total: number; overdue: number }>();
  if (ids.length) {
    const { data: links } = await supabase.from("concept_links").select("concept_id, artifact_id").in("concept_id", ids);
    const deckToStations = new Map<string, Set<string>>();
    for (const l of links ?? []) {
      const st = stationOf.get(l.concept_id as string);
      if (!st) continue;
      const set = deckToStations.get(l.artifact_id as string) ?? new Set<string>();
      set.add(st);
      deckToStations.set(l.artifact_id as string, set);
    }
    if (deckToStations.size) {
      const { data: rows } = await supabase
        .from("flashcards")
        .select("deck_id, due_at, repetitions")
        .eq("user_id", userId)
        .in("deck_id", [...deckToStations.keys()])
        .limit(3000);
      // A card is "overdue" a day after it fell due, and only once it has been learned.
      const cutoff = Date.now() - 86_400_000;
      for (const r of rows ?? []) {
        if (Number(r.repetitions) === 0) continue;
        for (const st of deckToStations.get(r.deck_id as string) ?? []) {
          const c = cards.get(st) ?? { total: 0, overdue: 0 };
          c.total += 1;
          if (new Date(r.due_at as string).getTime() < cutoff) c.overdue += 1;
          cards.set(st, c);
        }
      }
    }
  }

  const now = new Date();
  return Object.fromEntries(
    stations.map((s) => [s.id, memoryState({ mastery: s.mastery, checkedAt: s.checkedAt ?? null, cards: cards.get(s.id) }, now)]),
  );
}
