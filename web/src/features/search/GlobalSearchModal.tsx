import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { CalendarClock, Search, Server, ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useDebouncedValue } from "@/shared/hooks/use-debounce";
import { cn } from "@/shared/lib/utils";
import { Dialog } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Skeleton } from "@/shared/ui/skeleton";
import { MIN_QUERY_LENGTH, useGlobalSearch } from "./hooks";
import type { SearchGroup } from "./types";

const GROUP_ICONS = {
  agents: Server,
  policies: ShieldCheck,
  schedules: CalendarClock,
} as const;

export function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const debounced = useDebouncedValue(query, 250);
  const { groups } = useGlobalSearch(open ? debounced : "");
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const offsets = useMemo(() => {
    const map = new Map<string, number>();
    let at = 0;
    for (const g of groups) {
      map.set(g.key, at);
      at += g.items.length;
    }
    return map;
  }, [groups]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open ]);

  // Dialog moves focus to its panel on open; hand it to the input after that.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open ]);

  useEffect(() => {
    setActiveIndex((i) => (flat.length === 0 ? 0 : Math.min(i, flat.length - 1)));
  }, [flat.length]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeIndex ]);

  function pick(index: number): void {
    const item = flat[index];
    if (item === undefined) return;
    onClose();
    navigate(item.to);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === "ArrowDown" && flat.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % flat.length);
    } else if (e.key === "ArrowUp" && flat.length > 0) {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === "Enter") {
      pick(activeIndex);
    }
  }

  const trimmed = query.trim();
  const showHint = trimmed.length < MIN_QUERY_LENGTH;
  const showEmpty =
    !showHint && flat.length === 0 && groups.every((g: SearchGroup) => !g.isLoading);

  return (
    <Dialog
      open={open}
      title="Search"
      description="Across agents, policies, and schedules."
      onClose={onClose}
    >
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500"
          aria-hidden
        />
        <Input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={flat.length > 0}
          aria-controls="global-search-results"
          aria-label="Search agents, policies, and schedules"
          placeholder="Search agents, policies, schedules…"
          className="pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>

      <div ref={listRef} id="global-search-results" role="listbox" aria-label="Search results">
        {showHint ? (
          <p className="px-3 py-6 text-center text-sm text-gray-500">
            Type at least {MIN_QUERY_LENGTH} characters to search.
          </p>
        ) : showEmpty ? (
          <p className="px-3 py-6 text-center text-sm text-gray-500">No results for “{trimmed}”.</p>
        ) : (
          groups.map((g) => (
            <GroupBlock
              key={g.key}
              group={g}
              startIndex={offsets.get(g.key) ?? 0}
              activeIndex={activeIndex}
              onHover={setActiveIndex}
              onPick={pick}
            />
          ))
        )}
      </div>

      <p className="mt-3 border-t border-border pt-2 text-xs text-gray-500">
        ↑↓ to move · Enter to open · Esc to close
      </p>
    </Dialog>
  );
}

function GroupBlock({
  group,
  startIndex,
  activeIndex,
  onHover,
  onPick,
}: {
  group: SearchGroup;
  startIndex: number;
  activeIndex: number;
  onHover: (index: number) => void;
  onPick: (index: number) => void;
}) {
  const Icon = GROUP_ICONS[group.key];
  if (group.items.length === 0 && !group.isLoading) return null;
  return (
    <div>
      <p className="flex items-center gap-2 px-3 pb-1 pt-3 text-sm font-semibold">
        <Icon className="size-4 text-gray-500" aria-hidden />
        {group.label}
        {group.total > group.items.length && (
          <span className="text-xs font-normal text-gray-500">· {group.total} matches</span>
        )}
      </p>
      {group.isLoading && group.items.length === 0 ? (
        <div className="flex flex-col gap-1 px-3 py-1" aria-label={`Loading ${group.label}`}>
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : (
        <ul>
          {group.items.map((item, i) => {
            const index = startIndex + i;
            const active = index === activeIndex;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-active={active}
                  onClick={() => onPick(index)}
                  onMouseEnter={() => onHover(index)}
                  className={cn(
                    "flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left",
                    active ? "bg-primary/10" : undefined,
                  )}
                >
                  <span className="truncate text-sm font-medium">{item.title}</span>
                  {item.subtitle !== undefined && (
                    <span className="truncate text-xs text-gray-500">{item.subtitle}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
