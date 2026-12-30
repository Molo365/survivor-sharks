import type { PoolPickStatus } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";

type PickStatusValue = PoolPickStatus["pickStatus"] | "closed";

const statusCopy: Record<PickStatusValue, string> = {
  submitted: "Picks submitted",
  incomplete: "Partial picks — card not complete",
  pending: "No picks yet",
  not_required: "No pick required",
  closed: "Did not submit before lock",
};

const statusColor: Record<PickStatusValue, string> = {
  submitted: "bg-green-400",
  incomplete: "bg-sky-400",
  pending: "bg-red-400",
  not_required: "bg-muted-foreground/40",
  closed: "bg-red-500",
};

export function PickStatusIndicator({
  status,
  className,
}: {
  status?: PickStatusValue;
  className?: string;
}) {
  if (!status) return null;
  const copy = statusCopy[status] ?? status;
  const color = statusColor[status] ?? "bg-muted-foreground/40";

  return (
    <span
      role="img"
      aria-label={copy}
      title={copy}
      className={cn("inline-block h-2 w-2 shrink-0 rounded-full", color, className)}
    />
  );
}