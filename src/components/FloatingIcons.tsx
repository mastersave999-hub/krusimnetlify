"use client";

export function FloatingIcons({ variant = "login" }: { variant?: "login" | "dashboard" }) {
  if (variant === "dashboard") {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 overflow-hidden pointer-events-none z-0 opacity-60 sm:opacity-80"
        style={{ contain: "strict" }}
      >
        <span className="hidden sm:inline-block absolute top-[8%] right-[3%] text-2xl sticker-float-a select-none opacity-40">
          🌸
        </span>
        <span className="hidden md:inline-block absolute top-[18%] left-[2%] text-xl sticker-float-b select-none opacity-35">
          🎀
        </span>
        <span className="hidden lg:inline-block absolute top-[45%] right-[2%] text-2xl sticker-float-c select-none opacity-30">
          💖
        </span>
        <span className="hidden md:inline-block absolute bottom-[24%] left-[2%] text-xl sticker-float-d select-none opacity-35">
          🌷
        </span>
        <span className="absolute bottom-[14%] right-[4%] text-xl sm:text-2xl sticker-twinkle select-none opacity-40">
          ✨
        </span>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 overflow-hidden pointer-events-none z-0"
      style={{ contain: "strict" }}
    >
      <div
        className="absolute -top-32 -right-32 w-80 h-80 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(236,72,153,0.14) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute -bottom-32 -left-32 w-80 h-80 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(168,85,247,0.14) 0%, transparent 70%)",
        }}
      />

      <span className="absolute top-[8%] left-[6%] text-2xl sm:text-3xl sticker-float-a select-none opacity-70">
        🌸
      </span>
      <span className="absolute top-[12%] right-[8%] text-xl sm:text-2xl sticker-float-b select-none opacity-70">
        🎀
      </span>
      <span className="hidden sm:inline-block absolute top-[22%] left-[14%] text-xl sticker-twinkle select-none opacity-65">
        ✨
      </span>
      <span className="hidden md:inline-block absolute top-[8%] left-[44%] text-2xl sticker-float-c select-none opacity-60">
        💖
      </span>
      <span className="hidden sm:inline-block absolute top-[32%] right-[6%] text-2xl sm:text-3xl sticker-float-d select-none opacity-65">
        🍓
      </span>
      <span className="hidden md:inline-block absolute top-[55%] left-[5%] text-2xl sticker-float-b select-none opacity-60">
        🧸
      </span>
      <span className="hidden sm:inline-block absolute top-[65%] right-[7%] text-2xl sticker-float-a select-none opacity-60">
        🌷
      </span>
      <span className="absolute bottom-[16%] left-[8%] text-xl sticker-twinkle select-none opacity-65">
        ⭐
      </span>
      <span className="absolute bottom-[12%] right-[10%] text-xl sm:text-2xl sticker-float-c select-none opacity-65">
        🎀
      </span>
      <span className="hidden md:inline-block absolute bottom-[8%] left-[42%] text-xl sticker-heartbeat select-none opacity-60">
        💕
      </span>
    </div>
  );
}
