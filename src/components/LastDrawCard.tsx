"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { formatDateTime, formatMoney } from "@/lib/utils";
import type { LastDraw } from "@/lib/types";
import { Skeleton } from "./Skeleton";

export function LastDrawCard({ refreshKey }: { refreshKey?: number }) {
  const [draw, setDraw] = useState<LastDraw | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    api
      .getLastDraw()
      .then((d) => alive && setDraw(d))
      .catch(() => alive && setDraw(null));
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  if (draw === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (!draw) return null; // nothing drawn yet — keep UI clean

  const r = draw.drawResult || {};
  const rows: Array<[string, string | undefined]> = [
    ["รางวัลที่ 1", r.prize1st],
    ["เลขหน้า 3 ตัว", r.front3],
    ["เลขท้าย 3 ตัว", r.back3],
    ["เลขท้าย 2 ตัว", r.back2],
  ];

  return (
    <section className="glass-card rounded-2xl p-4 sm:p-5 space-y-3" aria-label="ผลสลากล่าสุด">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-krusim-amber" />
          ผลสลากงวดล่าสุด
        </h3>
        <span className="text-[11px] text-krusim-muted">{formatDateTime(draw.drawnAt)}</span>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        {rows
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="rounded-xl bg-krusim-dark/70 px-3 py-2">
              <dt className="text-[11px] text-krusim-muted">{label}</dt>
              <dd className="text-lg font-bold tracking-widest tabular-nums text-krusim-amber">{v}</dd>
            </div>
          ))}
      </dl>
      <div>
        <p className="text-xs text-krusim-muted mb-1.5">
          ผู้โชคดี {draw.winners.length} คน • แจกรวม {formatMoney(draw.totalPaid)} บาท
        </p>
        {draw.winners.length > 0 && (
          <ul className="space-y-1 max-h-40 overflow-y-auto pr-1">
            {draw.winners.map((w, i) => (
              <li
                key={`${w.room}-${w.no}-${w.ticketNumber}-${i}`}
                className="flex items-center justify-between gap-2 text-xs rounded-lg bg-krusim-dark/50 px-2.5 py-1.5"
              >
                <span className="truncate">
                  ม.{w.room} #{w.no} {w.name}
                </span>
                <span className="shrink-0 tabular-nums text-krusim-amber">
                  +{formatMoney(w.prizeAmount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
