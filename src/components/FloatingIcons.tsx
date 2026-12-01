"use client";

import { Sparkles, Coins, Star } from "lucide-react";

export function FloatingIcons() {
  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
      <div
        className="absolute top-20 left-[8%] text-krusim-pink/10"
        style={{ animation: "floatA 7s ease-in-out infinite" }}
      >
        <Coins className="w-10 h-10" />
      </div>
      <div
        className="absolute top-44 right-[10%] text-krusim-amber/10"
        style={{ animation: "floatB 8s ease-in-out infinite" }}
      >
        <Sparkles className="w-9 h-9" />
      </div>
      <div
        className="absolute bottom-32 left-[14%] text-krusim-amber/10"
        style={{ animation: "floatB 9s ease-in-out infinite" }}
      >
        <Star className="w-8 h-8" />
      </div>
    </div>
  );
}
