"use client";

import { useEffect, useState } from "react";
import { Trophy } from "lucide-react";
import { api } from "@/lib/api";
import { cn, formatMoney } from "@/lib/utils";
import type { Student } from "@/lib/types";
import { ListSkeleton } from "./Skeleton";

const MEDALS = ["🥇", "🥈", "🥉"];

export function Leaderboard({
  room,
  myNo,
  refreshKey,
}: {
  room: string;
  myNo: number;
  refreshKey?: number;
}) {
  const [list, setList] = useState<Student[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .getStudents(room)
      .then((rows) => {
        if (!alive) return;
        setList(rows);
        setFailed(false);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [room, refreshKey]);

  const ranked = (list ?? [])
    .filter((s) => s && s.name)
    .sort((a, b) => Number(b.money || 0) - Number(a.money || 0))
    .map((s, i) => ({ s, rank: i + 1 }));
  const me = ranked.find((r) => r.s.no === myNo);
  const limit = expanded ? 10 : 5;
  const top = ranked.slice(0, limit);
  const meInTop = top.some((r) => r.s.no === myNo);

  return (
    <section className="glass-card rounded-2xl p-4 sm:p-5 space-y-3" aria-label="อันดับเงินในห้อง">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold flex items-center gap-2">
          <Trophy className="w-4 h-4 text-krusim-amber" />
          อันดับเงินในห้อง ม.{room}
        </h3>
        {me && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-krusim-pink/15 text-krusim-pink-light border border-krusim-pink/25 tabular-nums">
            คุณอันดับ {me.rank}/{ranked.length}
          </span>
        )}
      </div>

      {list === null && !failed && <ListSkeleton rows={4} />}
      {failed && <p className="text-xs text-krusim-muted">โหลดอันดับไม่สำเร็จ ลองรีเฟรชอีกครั้ง</p>}

      {list !== null && (
        <ol className="space-y-1.5">
          {top.map(({ s, rank }) => (
            <li
              key={s.no}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2 text-sm",
                s.no === myNo
                  ? "bg-krusim-pink/15 border border-krusim-pink/30"
                  : "bg-krusim-dark/60 border border-transparent"
              )}
            >
              <span className="w-7 text-center font-bold tabular-nums">
                {MEDALS[rank - 1] ?? rank}
              </span>
              <span className="flex-1 min-w-0 truncate">
                {s.name}
                {s.no === myNo && <span className="text-krusim-pink-light"> (คุณ)</span>}
              </span>
              <span className="tabular-nums font-semibold text-krusim-white">
                {formatMoney(Number(s.money || 0))}
              </span>
            </li>
          ))}
          {me && !meInTop && (
            <li className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm bg-krusim-pink/15 border border-krusim-pink/30">
              <span className="w-7 text-center font-bold tabular-nums">{me.rank}</span>
              <span className="flex-1 min-w-0 truncate">{me.s.name} (คุณ)</span>
              <span className="tabular-nums font-semibold">{formatMoney(Number(me.s.money || 0))}</span>
            </li>
          )}
        </ol>
      )}

      {ranked.length > 5 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full min-h-[40px] text-xs font-medium text-krusim-gray-light hover:text-white rounded-xl border border-krusim-border/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-krusim-pink/50"
        >
          {expanded ? "ย่อ" : "ดู 10 อันดับแรก"}
        </button>
      )}
    </section>
  );
}
