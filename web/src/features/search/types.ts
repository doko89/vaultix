import type { ID } from "@/shared/types";

// Global search result shapes (grouped modal in the topbar).

export interface SearchItem {
  id: ID;
  title: string;
  subtitle?: string | undefined;
  /** Client route to open when the item is picked. */
  to: string;
}

export interface SearchGroup {
  key: "agents" | "policies" | "schedules";
  label: string;
  items: SearchItem[];
  /** Total matches (may exceed items.length, which is capped). */
  total: number;
  isLoading: boolean;
}
