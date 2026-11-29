export type Theme = "dark" | "light" | "system";

export type LLMProvider = "openai" | "ollama";

export interface OpenAISettings {
  api_key_set: boolean;
  base_url: string;
  model: string;
  max_input_tokens: number;
}

export interface OllamaSettings {
  url: string;
  model: string;
  max_input_tokens: number;
}

export interface ProviderProfile {
  id: string;
  name: string;
  provider: LLMProvider;
  url: string;
  model: string;
  max_input_tokens: number;
  api_key_set: boolean;
}

export type ProviderProfileDraft = Omit<ProviderProfile, "id" | "api_key_set"> & {
  api_key?: string;
};

export interface Settings {
  theme: Theme;
  llm_provider: LLMProvider;
  openai: OpenAISettings;
  ollama: OllamaSettings;
  username: string;
  created_at: string;
  result_row_limit: number;
  max_input_tokens: number;
  auto_sql_retry: boolean;
  auto_sql_retry_max: number;
  auto_chart_display: boolean;
  provider_profiles: ProviderProfile[];
  active_provider_id: string | null;
}

export type SettingsUpdate = Omit<
  Partial<Settings>,
  "openai" | "provider_profiles" | "active_provider_id"
> & {
  openai?: Omit<OpenAISettings, "api_key_set"> & { api_key?: string };
};

export interface TestLLMRequest {
  provider: LLMProvider;
  api_key?: string;
  url?: string;
  model?: string;
  profile_id?: string;
}

export interface TestLLMResponse {
  success: boolean;
  provider: LLMProvider;
  latency_ms: number;
  message: string;
  models?: string[];
}

export interface PullModelResponse {
  success: boolean;
  model: string;
}
