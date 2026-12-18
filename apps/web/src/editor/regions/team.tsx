import { useCallback, useRef } from "react";
import { headerTeam, toTeamStatus, type HeaderTeam } from "@/adapters/team";
import { useLive, type LiveState } from "@/data/live";

const sameChip = (a: HeaderTeam | null, b: HeaderTeam | null) => a === b || (a !== null && b !== null && a.name === b.name && a.online === b.online && a.access === b.access);

/** For `header.tsx`: `team` chip of `EditorHeader`. `team` is `null` without a joined team, so nothing shows; clicking the chip navigates to Settings › Team. */
export function useTeamHeader() {
  // The chip shows the name and the online count: a status that changes neither (a heartbeat, a doc list) does not re-render the header.
  // The selector runs on every store update (every delta): the chip is made again only when the raw status is another object.
  // The doc in view decides the read-only badge (it shows only in a shared workspace), so it is part of the cache key.
  const last = useRef<{ raw: LiveState["team"]; docId: string; chip: ReturnType<typeof headerTeam> } | null>(null);
  const select = useCallback((s: LiveState) => {
    const cached = last.current;
    const docId = s.doc?.id ?? "";
    if (cached && cached.raw === s.team && cached.docId === docId) return cached.chip;
    const chip = headerTeam(toTeamStatus(s.team, { docId }));
    last.current = { raw: s.team, docId, chip };
    return chip;
  }, []);
  const team = useLive(select, sameChip);
  return { team };
}
