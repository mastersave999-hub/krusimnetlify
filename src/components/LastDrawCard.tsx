"use client";

import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { formatCardRewardSummary } from "@/lib/lotto";
import { formatDateTime, formatMoney } from "@/lib/utils";
import type { LastDraw } from "@/lib/types";
import { Skeleton } from "./Skeleton";

export function LastDrawCard({ refreshKey, room }: { refreshKey?: number; room?: string }) {
  const [draw, setDraw] = useState<LastDraw | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    api
      .getLastDraw(room, Boolean(refreshKey))
      .then((d) => alive && setDraw(d))
      .catch(() => alive && setDraw(null));
    return () => {
      alive = false;
    };
  }, [refreshKey, room]);

  if (draw === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (!draw) return null; // nothing drawn yet — keep UI clean

  const r = draw.drawResult || {};
  const derivedRows: Array<[string, string | undefined]> = [
    ["เลขหน้า 3 ตัว", r.front3],
    ["เลขท้าย 3 ตัว", r.back3],
    ["เลขท้าย 2 ตัว", r.back2],
  ];

  const isCardMode =
    draw.rewardMode === "cards" ||
    (draw.totalCards ?? 0) > 0 ||
    draw.winners.some((w) => Boolean(w.prizeReward));

  return (
    <section className="glass-card rounded-2xl p-4 sm:p-5 space-y-3" aria-label="ผลสลากล่าสุด">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-sm font-bold flex items-center gap-2 truncate">
            <Sparkles className="w-4 h-4 text-krusim-amber shrink-0" />
            ผลสลากงวดล่าสุด
          </h3>
          {draw.room && (
            <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-krusim-amber/15 border border-krusim-amber/30 text-krusim-amber">
              {draw.room === "ALL" ? "ทุกห้อง" : `ม.${draw.room}`}
            </span>
          )}
        </div>
        <span className="text-[11px] text-krusim-muted shrink-0">{formatDateTime(draw.drawnAt)}</span>
      </div>

      {r.prize1st && (
        <div className="rounded-xl bg-krusim-amber/10 border border-krusim-amber/30 px-3.5 py-2.5 text-center">
          <p className="text-[11px] text-krusim-muted">เลขรางวัลที่ออก (6 หลัก)</p>
          <p className="text-2xl font-bold tracking-[0.2em] font-mono tabular-nums text-krusim-amber mt-0.5">
            {r.prize1st}
          </p>
        </div>
      )}

      <dl className="grid grid-cols-3 gap-2">
        {derivedRows
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="rounded-xl bg-krusim-dark/70 px-2.5 py-2 text-center">
              <dt className="text-[10px] text-krusim-muted">{label}</dt>
              <dd className="text-base font-bold tracking-widest font-mono tabular-nums text-krusim-amber-light">
                {v}
              </dd>
            </div>
          ))}
      </dl>

      <div>
        {draw.winners.length === 0 ? (
          <p className="text-xs text-krusim-muted">ไม่มีผู้ถูกรางวัลในงวดนี้</p>
        ) : isCardMode ? (
          <p className="text-xs text-krusim-muted mb-1.5">
            ผู้ถูกรางวัล {draw.winners.length} ใบ •{" "}
            <span className="text-krusim-amber font-medium">
              {formatCardRewardSummary(draw.totalCards || 0, draw.totalRealCash || 0)}
            </span>
          </p>
        ) : (
          <p className="text-xs text-krusim-muted mb-1.5">
            ผู้โชคดี {draw.winners.length} คน • แจกรวม {formatMoney(draw.totalPaid)} บาท
          </p>
        )}

        {draw.winners.length > 0 && (
          <ul className="space-y-1 max-h-40 overflow-y-auto pr-1">
            {draw.winners.map((w, i) => (
              <li
                key={`${w.room}-${w.no}-${w.ticketNumber}-${i}`}
                className="flex items-center justify-between gap-2 text-xs rounded-lg bg-krusim-dark/50 px-2.5 py-1.5"
              >
                <span className="truncate">
                  ม.{w.room} #{w.no} {w.name} ({w.ticketNumber})
                </span>
                {isCardMode ? (
                  <span className="shrink-0 text-krusim-amber font-medium">
                    {w.prizeReward || w.prizeType}
                  </span>
                ) : (
                  <span className="shrink-0 tabular-nums text-krusim-amber">
                    +{formatMoney(w.prizeAmount)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
