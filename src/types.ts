export type KitoolModelType = "chat" | "image" | "video" | (string & {});

export interface KitoolEndpoint {
  protocol: string;
  path: string;
}

export interface KitoolArchitecture {
  input_modalities?: string[];
  output_modalities?: string[];
}

export interface KitoolCapabilities {
  tool_call?: boolean;
  reasoning?: boolean;
  reasoning_efforts?: string[];
  structured_output?: boolean;
}

export interface KitoolMetadata {
  family?: string;
  status?: string;
  release_date?: string;
  last_updated?: string;
  knowledge?: string;
  open_weights?: boolean;
}

export interface KitoolTimePricingWindow {
  start_time: string;
  end_time: string;
  utc_start_time?: string;
  utc_end_time?: string;
}

export interface KitoolTimePricingRate {
  multiplier: number;
  windows: KitoolTimePricingWindow[];
  input?: number;
  output?: number;
  cache_read?: number;
}

export interface KitoolTimePricing {
  enabled: boolean;
  current_multiplier?: number;
  current_input?: number;
  current_output?: number;
  current_cache_read?: number;
  base_input?: number;
  base_output?: number;
  base_cache_read?: number;
  timezone?: string;
  rates?: KitoolTimePricingRate[];
}

export interface KitoolPricingTier {
  label?: string;
  resolution?: string;
  unit?: string;
  price?: number;
  input_price?: number;
}

export interface KitoolPricing {
  billing_mode?: "token" | "image" | "video" | (string & {});
  currency?: string;
  unit?: string;
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
  cache_write_1h?: number;
  official_input?: number;
  official_output?: number;
  official_cache_read?: number;
  official_cache_write?: number;
  official_cache_write_1h?: number;
  savings_percent?: number;
  min_price?: number;
  max_price?: number;
  tiers?: KitoolPricingTier[];
  time_pricing?: KitoolTimePricing;
}

export interface KitoolGroupPricing {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
  cache_write_1h?: number;
}

export interface KitoolGroup {
  id: number;
  name: string;
  platform?: string;
  rate_multiplier?: number;
  pricing?: KitoolGroupPricing;
}

export interface KitoolModel {
  id: string;
  object?: string;
  name: string;
  provider: string;
  owned_by?: string;
  type: KitoolModelType;
  canonical_id?: string;
  endpoints?: KitoolEndpoint[];
  context_length?: number;
  max_input_tokens?: number;
  max_output_tokens?: number;
  architecture?: KitoolArchitecture;
  capabilities?: KitoolCapabilities;
  metadata?: KitoolMetadata;
  pricing?: KitoolPricing;
  groups?: KitoolGroup[];
}

export interface KitoolModelsResponse {
  object?: string;
  provider?: string;
  base_url?: string;
  updated_at?: string;
  currency?: string;
  pricing_unit?: string;
  active_vendors?: string[];
  data: KitoolModel[];
}

export interface AvailableModelAggregateGroup {
  id: number;
  name: string;
  rate_multiplier?: number;
}

export interface AvailableModelEntry {
  id: string;
  object?: string;
  owned_by?: string;
  aggregate_groups?: AvailableModelAggregateGroup[];
}

export interface AvailableModelsResponse {
  object?: string;
  data: AvailableModelEntry[];
  aggregate_incomplete: boolean;
  aggregate_incomplete_group_ids: number[];
  isAggregateKey: boolean;
  keySource: string;
}

export interface ChatCompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
  total_cost?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  };
  completion_tokens_details?: {
    reasoning_tokens?: number;
  };
}

export interface ChatCompletionChoice {
  index?: number;
  finish_reason?: string | null;
  message?: {
    role?: string;
    content?: string | Array<{ type?: string; text?: string }> | null;
    refusal?: string | null;
    reasoning_content?: string | null;
  };
}

export interface ChatCompletionResponse {
  id?: string;
  model?: string;
  cost?: number;
  choices?: ChatCompletionChoice[];
  usage?: ChatCompletionUsage;
}

export interface KitoolGroupAttempt {
  groupId: number;
  status?: string;
}

export interface AskModelRequest {
  model: string;
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: string;
  signal?: AbortSignal;
  /**
   * Optional pre-resolved catalog metadata (undefined = fetch catalog normally;
   * null = caller already verified model is not in catalog, skip duplicate lookup).
   */
  resolvedModelMeta?: KitoolModel | null;
}

export interface AskModelResult {
  requestedModel: string;
  resolvedModel: string;
  provider?: string;
  content: string;
  refusal?: string;
  reasoningContent?: string;
  finishReason?: string | null;
  latencyMs: number;
  usage?: ChatCompletionUsage;
  /** Actual channel group ID returned by Kitool gateway via X-Kitool-Group-ID. */
  actualGroupId?: number;
  /** Human-readable channel group name matched from catalog groups[].id. */
  actualGroupName?: string;
  /** Ordered channel attempts parsed from X-Kitool-Group-Attempts (supports both `61` and `47:unavailable`). */
  attemptedGroups?: KitoolGroupAttempt[];
  /** Ordered channel group IDs attempted during aggregate routing. */
  attemptedGroupIds?: number[];
  /** Human-readable attempted group labels (e.g. "Gemini (#47: unavailable)"). */
  attemptedGroupLabels?: string[];
  /** Exact billed USD cost when explicitly returned by the upstream API. */
  actualCostUsd?: number;
  /** Estimated USD cost (exact channel if X-Kitool-Group-ID matched, otherwise lowest-channel estimate). */
  estimatedCostUsd?: number;
  /** Highest-channel estimated USD cost when multiple channel groups exist and actual group is unknown. */
  estimatedCostMaxUsd?: number;
  officialCostUsd?: number;
  costBasis?: "actual-api" | "actual-channel" | "channel-range" | "single-channel";
}
