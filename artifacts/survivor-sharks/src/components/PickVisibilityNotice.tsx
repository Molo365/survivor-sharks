import { useState } from "react";
import { ChevronDown, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  NFL_OFFICE_GRID_VISIBILITY_NOTICE,
  NFL_OFFICE_SURVIVOR_VISIBILITY_NOTICE,
} from "@/lib/nflOfficePoolCopy";

type PickVisibilityNoticeProps = {
  kind: "survivor" | "pickem-season" | "nfl-office-grid";
};

const NOTICE_COPY = {
  survivor: NFL_OFFICE_SURVIVOR_VISIBILITY_NOTICE,
  "pickem-season": NFL_OFFICE_GRID_VISIBILITY_NOTICE,
  "nfl-office-grid": NFL_OFFICE_GRID_VISIBILITY_NOTICE,
} as const;

function readExpanded(storageKey: string, defaultOpen: boolean): boolean {
  try {
    const stored = localStorage.getItem(`${storageKey}-expanded`);
    if (stored === "0") return false;
    if (stored === "1") return true;
  } catch {
    /* ignore */
  }
  return defaultOpen;
}

function persistExpanded(storageKey: string, open: boolean) {
  try {
    localStorage.setItem(`${storageKey}-expanded`, open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function PickVisibilityNotice({ kind }: PickVisibilityNoticeProps) {
  const storageKey = `pick-visibility-${kind}`;
  const [open, setOpen] = useState(() => readExpanded(storageKey, false));

  return (
    <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5">
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          persistExpanded(storageKey, next);
        }}
      >
        <CollapsibleTrigger className="flex w-full items-center gap-3 px-4 py-3.5 text-left min-h-[44px]">
          <div className="rounded-full bg-amber-500/10 p-2 shrink-0">
            <Eye className="h-4 w-4 text-amber-400" />
          </div>
          <span className="flex-1 min-w-0 text-sm font-semibold leading-snug text-foreground">
            Pick visibility
          </span>
          <ChevronDown
            className={cn(
              "w-5 h-5 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-4 pb-3.5 pl-[3.25rem] text-sm leading-snug text-muted-foreground border-t border-border/20">
          {NOTICE_COPY[kind]}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}