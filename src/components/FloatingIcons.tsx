"use client";

export function FloatingIcons({ variant = "login" }: { variant?: "login" | "dashboard" }) {
  if (variant === "dashboard") {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 overflow-hidden pointer-events-none z-0"
        style={{ contain: "strict" }}
      >
        <span className="absolute top-[6%] right-[4%] text-2xl sticker-float-a select-none opacity-55">
          🌸
        </span>
        <span className="absolute top-[15%] left-[3%] text-xl sticker-float-b select-none opacity-45">
          🎀
        </span>
        <span className="absolute top-[40%] right-[2%] text-2xl sticker-float-c select-none opacity-35">
          💖
        </span>
        <span className="absolute bottom-[30%] left-[2%] text-xl sticker-float-d select-none opacity-45">
          🌷
        </span>
        <span className="absolute bottom-[15%] right-[5%] text-2xl sticker-twinkle select-none opacity-55">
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
          background: "radial-gradient(circle, rgba(236,72,153,0.12) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute -bottom-32 -left-32 w-80 h-80 rounded-full"
        style={{
          background: "radial-gradient(circle, rgba(168,85,247,0.12) 0%, transparent 70%)",
        }}
      />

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
