export type MessageRole = "user" | "assistant";

export interface ChatContextUsage {
  sections: { name: string; text: string; tokens: number }[];
  estimated_input_tokens: number;
  input_budget: number;
  context_window: number | null;
  response_reserve: number;
  compacted: boolean;
  history_omitted: boolean;
  over_budget: boolean;
  provider_prompt_tokens: number | null;
}

export interface ResultColumn {
  key: string;
  label: string;
}

export interface ResultTable {
  columns: ResultColumn[];
  rows: Record<string, unknown>[];
  total_rows: number;
  page?: number;
  page_size?: number;
  total_pages?: number;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: MessageRole;
  content: string;
  created_at: string;
  sql_generated?: string;
  sql_execution_ms?: number;
  llm_generation_ms?: number;
  token_count_input?: number;
  token_count_output?: number;
  confidence_score?: number;
  result_row_count?: number;
  result_data?: ResultTable;
  nl_summary?: string;
  source_sheet_ids?: string[];
  is_typing?: boolean;
  typing_status?: string;
  session_title?: string;
  feedback?: string;
  feedback_reason?: string;
  parent_user_message_id?: string;
  version?: number;
  sql_gen_ms?: number;
  summary_gen_ms?: number;
  total_ms?: number;
  model_name?: string;
  total_tokens?: number;
  is_error?: boolean;
  context_usage?: ChatContextUsage | null;
  followups?: string[];
  chart_url?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  is_favorite: boolean;
  message_count?: number;
}
