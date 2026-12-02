import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-xl bg-krusim-border/40 motion-reduce:animate-none",
        className
      )}
    />
  );
}

/** Full-page placeholder that mirrors the student dashboard layout. */
export function DashboardSkeleton() {
  return (
    <div className="min-h-screen" role="status" aria-label="กำลังโหลดข้อมูล">
      <div className="border-b border-krusim-border/70 bg-krusim-black/85">
        <div className="container-app flex items-center justify-between gap-3 py-3">
          <div className="flex items-center gap-3">
            <Skeleton className="w-10 h-10" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-10" />
            <Skeleton className="h-10 w-16" />
          </div>
        </div>
      </div>
      <div className="container-app py-5 sm:py-6 lg:py-8 lg:flex lg:gap-7">
        <div className="hidden lg:block lg:w-64 shrink-0 space-y-4">
          <Skeleton className="h-36 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          <div className="lg:col-span-5 space-y-4">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-24 rounded-2xl" />
              <Skeleton className="h-24 rounded-2xl" />
            </div>
          </div>
          <div className="lg:col-span-7">
            <Skeleton className="h-80 rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" role="status" aria-label="กำลังโหลดรายการ">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-14 rounded-xl" />
      ))}
    </div>
  );
}
