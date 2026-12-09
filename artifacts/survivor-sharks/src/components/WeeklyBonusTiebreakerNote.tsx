import { cn } from "@/lib/utils";

/** One-line tiebreaker callout — scannable on mobile. */
export function WeeklyBonusTiebreakerNote({
  headline,
  detail,
  className,
}: {
  headline: string;
  detail?: string | null;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "text-xs leading-snug text-amber-100/90 bg-amber-500/8 border border-amber-500/20 rounded-md px-2.5 py-1.5",
        className,
      )}
    >
      <span className="font-semibold text-amber-200">{headline}</span>
      {detail ? (
        <span className="text-amber-100/75">
          {" "}
          · {detail}
        </span>
      ) : null}
    </p>
  );
}