"use client";

export function FloatingIcons({ variant = "login" }: { variant?: "login" | "dashboard" }) {
  if (variant === "dashboard") {
    return (
      <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
        <span className="absolute top-[6%] right-[4%] text-2xl sticker-float-a select-none opacity-60">
          🌸
        </span>
        <span className="absolute top-[15%] left-[3%] text-xl sticker-float-b select-none opacity-50">
          🎀
        </span>
        <span className="absolute top-[40%] right-[2%] text-2xl sticker-float-c select-none opacity-40">
          💖
        </span>
        <span className="absolute bottom-[30%] left-[2%] text-xl sticker-float-d select-none opacity-50">
          🌷
        </span>
        <span className="absolute bottom-[15%] right-[5%] text-2xl sticker-twinkle select-none opacity-60">
          ✨
        </span>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
      <div className="absolute -top-40 -right-40 w-80 h-80 bg-krusim-pink/10 rounded-full blur-3xl" />
      <div className="absolute -bottom-40 -left-40 w-80 h-80 bg-purple-500/10 rounded-full blur-3xl" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-rose-500/5 rounded-full blur-3xl" />

      <span className="absolute top-[8%] left-[6%] text-3xl sticker-float-a select-none">
        🌸
      </span>
      <span className="absolute top-[12%] right-[8%] text-2xl sticker-float-b select-none">
        🎀
      </span>
      <span className="absolute top-[22%] left-[14%] text-xl sticker-twinkle select-none">
        ✨
      </span>
      <span className="absolute top-[5%] left-[42%] text-2xl sticker-float-c select-none">
        💖
      </span>
      <span className="absolute top-[30%] right-[5%] text-3xl sticker-float-d select-none">
        🍓
      </span>
      <span className="absolute top-[55%] left-[4%] text-2xl sticker-float-b select-none">
        🧸
      </span>
      <span className="absolute top-[65%] right-[7%] text-2xl sticker-float-a select-none">
        🌷
      </span>
      <span className="absolute bottom-[18%] left-[10%] text-xl sticker-twinkle select-none">
        ⭐
      </span>
      <span className="absolute bottom-[12%] right-[12%] text-2xl sticker-float-c select-none">
        🎀
      </span>
      <span className="absolute bottom-[8%] left-[40%] text-xl sticker-heartbeat select-none">
        💕
      </span>
      <span className="absolute top-[80%] left-[25%] text-lg sticker-float-d select-none">
        🌸
      </span>
      <span className="absolute top-[18%] right-[22%] text-lg sticker-twinkle select-none">
        💫
      </span>
    </div>
  );
}
