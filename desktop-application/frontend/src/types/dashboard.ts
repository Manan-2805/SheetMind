import type { ResultTable } from "@/types/ChatMessage";

export type WidgetKind = "table" | "kpi" | "chart";

export interface DashboardWidget {
  id: string;
  title: string;
  kind: WidgetKind;
  x: string | null;
  y: string | null;
  chart_type: "bar" | "line";
  refreshed_at: string | null;
  error: string | null;
  result: ResultTable | null;
}

export interface Dashboard {
  id: string;
  title: string;
  widgets: DashboardWidget[];
}

export type PinOrigin = { message_id: string } | { saved_query_id: string };
export type PinRequest = PinOrigin & {
  title: string;
  new_dashboard_title?: string;
  kind: WidgetKind;
  x?: string;
  y?: string;
  chart_type?: "bar" | "line";
};
