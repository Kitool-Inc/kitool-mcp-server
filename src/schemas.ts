import * as z from "zod";
import {
  AvailableModelAggregateGroup,
  AvailableModelEntry,
  ChatCompletionResponse,
  KitoolModel,
} from "./types.js";

const EndpointSchema = z.object({
  protocol: z.string().min(1),
  path: z.string().min(1),
});

const ArchitectureSchema = z
  .object({
    input_modalities: z.array(z.string()).optional(),
    output_modalities: z.array(z.string()).optional(),
  })
  .passthrough();

const CapabilitiesSchema = z
  .object({
    tool_call: z.boolean().optional(),
    reasoning: z.boolean().optional(),
    reasoning_efforts: z.array(z.string()).optional(),
    structured_output: z.boolean().optional(),
  })
  .passthrough();

const MetadataSchema = z
  .object({
    family: z.string().optional(),
    status: z.string().optional(),
    release_date: z.string().optional(),
    last_updated: z.string().optional(),
    knowledge: z.string().optional(),
    open_weights: z.boolean().optional(),
  })
  .passthrough();

const TimePricingWindowSchema = z
  .object({
    start_time: z.string(),
    end_time: z.string(),
    utc_start_time: z.string().optional(),
    utc_end_time: z.string().optional(),
  })
  .passthrough();

const TimePricingRateSchema = z
  .object({
    multiplier: z.number(),
    windows: z.array(TimePricingWindowSchema),
    input: z.number().optional(),
    output: z.number().optional(),
    cache_read: z.number().optional(),
  })
  .passthrough();

const TimePricingSchema = z
  .object({
    enabled: z.boolean(),
    current_multiplier: z.number().optional(),
    current_input: z.number().optional(),
    current_output: z.number().optional(),
    current_cache_read: z.number().optional(),
    base_input: z.number().optional(),
    base_output: z.number().optional(),
    base_cache_read: z.number().optional(),
    timezone: z.string().optional(),
    rates: z.array(TimePricingRateSchema).optional(),
  })
  .passthrough();

const PricingTierSchema = z
  .object({
    label: z.string().optional(),
    resolution: z.string().optional(),
    unit: z.string().optional(),
    price: z.number().optional(),
    input_price: z.number().optional(),
  })
  .passthrough();

const PricingSchema = z
  .object({
    billing_mode: z.string().optional(),
    currency: z.string().optional(),
    unit: z.string().optional(),
    input: z.number().optional(),
    output: z.number().optional(),
    cache_read: z.number().optional(),
    cache_write: z.number().optional(),
    cache_write_1h: z.number().optional(),
    official_input: z.number().optional(),
    official_output: z.number().optional(),
    official_cache_read: z.number().optional(),
    official_cache_write: z.number().optional(),
    official_cache_write_1h: z.number().optional(),
    savings_percent: z.number().optional(),
    min_price: z.number().optional(),
    max_price: z.number().optional(),
    tiers: z.array(PricingTierSchema).optional(),
    time_pricing: TimePricingSchema.optional(),
  })
  .passthrough();

const GroupPricingSchema = z
  .object({
    input: z.number().optional(),
    output: z.number().optional(),
    cache_read: z.number().optional(),
    cache_write: z.number().optional(),
    cache_write_1h: z.number().optional(),
  })
  .passthrough();

const GroupSchema = z
  .object({
    id: z.number(),
    name: z.string(),
    platform: z.string().optional(),
    rate_multiplier: z.number().optional(),
    pricing: GroupPricingSchema.optional(),
  })
  .passthrough();

export const KitoolModelSchema = z
  .object({
    id: z.string().min(1),
    object: z.string().optional(),
    name: z.string().min(1),
    provider: z.string().min(1),
    owned_by: z.string().optional(),
    type: z.string().min(1),
    canonical_id: z.string().optional(),
    endpoints: z.array(EndpointSchema).optional(),
    context_length: z.number().optional(),
    max_input_tokens: z.number().optional(),
    max_output_tokens: z.number().optional(),
    architecture: ArchitectureSchema.optional(),
    capabilities: CapabilitiesSchema.optional(),
    metadata: MetadataSchema.optional(),
    pricing: PricingSchema.optional(),
    groups: z.array(GroupSchema).optional(),
  })
  .passthrough();

export const KitoolCatalogEnvelopeSchema = z
  .object({
    object: z.string().optional(),
    provider: z.string().optional(),
    base_url: z.string().optional(),
    updated_at: z.string().optional(),
    currency: z.string().optional(),
    pricing_unit: z.string().optional(),
    active_vendors: z.array(z.string()).optional(),
    data: z.array(z.unknown()),
  })
  .passthrough();

const AvailableAggregateGroupSchema = z
  .object({
    id: z.number().int(),
    name: z.string().min(1),
    rate_multiplier: z.number().optional(),
  })
  .passthrough();

const AvailableModelItemSchema = z
  .object({
    id: z.string().min(1).optional(),
    slug: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    object: z.string().optional(),
    owned_by: z.string().optional(),
    aggregate_groups: z.array(AvailableAggregateGroupSchema).optional(),
  })
  .passthrough();

const AvailableModelsEnvelopeSchema = z
  .object({
    object: z.string().optional(),
    data: z.array(z.unknown()).optional(),
    models: z.array(z.unknown()).optional(),
    aggregate_incomplete: z.boolean().optional(),
    aggregate_incomplete_group_ids: z.array(z.number().int()).optional(),
  })
  .passthrough();

const ContentPartSchema = z
  .object({
    type: z.string().optional(),
    text: z.string().optional(),
  })
  .passthrough();

const ChatChoiceSchema = z
  .object({
    index: z.number().optional(),
    finish_reason: z.string().nullable().optional(),
    message: z
      .object({
        role: z.string().optional(),
        content: z.union([z.string(), z.array(ContentPartSchema)]).nullable().optional(),
        refusal: z.string().nullable().optional(),
        reasoning_content: z.string().nullable().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const ChatUsageSchema = z
  .object({
    prompt_tokens: z.number().optional(),
    completion_tokens: z.number().optional(),
    total_tokens: z.number().optional(),
    cost: z.number().optional(),
    total_cost: z.number().optional(),
    prompt_tokens_details: z
      .object({
        cached_tokens: z.number().optional(),
      })
      .passthrough()
      .optional(),
    completion_tokens_details: z
      .object({
        reasoning_tokens: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const ChatCompletionResponseSchema = z
  .object({
    id: z.string().optional(),
    model: z.string().optional(),
    cost: z.number().optional(),
    choices: z.array(ChatChoiceSchema).min(1),
    usage: ChatUsageSchema.optional(),
  })
  .passthrough();

export function parseCatalogModels(rawItems: unknown[]): {
  models: KitoolModel[];
  skippedCount: number;
} {
  const models: KitoolModel[] = [];
  let skippedCount = 0;
  for (const item of rawItems) {
    const parsed = KitoolModelSchema.safeParse(item);
    if (parsed.success) {
      models.push(parsed.data as KitoolModel);
    } else {
      skippedCount += 1;
    }
  }
  return { models, skippedCount };
}

export function extractEmbeddedUpstreamError(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Upstream response is not a JSON object.";
  }

  const record = payload as Record<string, unknown>;

  if ("error" in record && record.error !== undefined && record.error !== null) {
    if (typeof record.error === "string" && record.error.trim().length > 0) {
      return record.error;
    }
    if (typeof record.error === "object") {
      const errObj = record.error as Record<string, unknown>;
      if (typeof errObj.message === "string" && errObj.message.trim().length > 0) {
        return errObj.message;
      }
      if (typeof errObj.code === "string" || typeof errObj.code === "number") {
        return `Upstream error code: ${String(errObj.code)}`;
      }
    }
    return "Upstream returned an error payload with HTTP 200.";
  }

  if (
    typeof record.code === "number" &&
    record.code >= 400 &&
    !("choices" in record) &&
    !("data" in record)
  ) {
    const msg =
      typeof record.message === "string" && record.message.trim().length > 0
        ? record.message
        : `Upstream error code ${record.code}`;
    return msg;
  }

  return undefined;
}

export function parseAvailableModelsPayload(payload: unknown):
  | {
      ok: true;
      data: {
        object?: string;
        entries: AvailableModelEntry[];
        skippedCount: number;
        aggregate_incomplete: boolean;
        aggregate_incomplete_group_ids: number[];
      };
    }
  | { ok: false; error: string } {
  const embeddedError = extractEmbeddedUpstreamError(payload);
  if (embeddedError) {
    return { ok: false, error: embeddedError };
  }

  const envelope = AvailableModelsEnvelopeSchema.safeParse(payload);
  if (!envelope.success) {
    return {
      ok: false,
      error: "Unexpected response shape from /v1/models.",
    };
  }

  const rawList = envelope.data.data ?? envelope.data.models;
  if (!Array.isArray(rawList)) {
    return {
      ok: false,
      error: 'Unexpected response shape from /v1/models: missing "data" array.',
    };
  }

  const entries: AvailableModelEntry[] = [];
  let skippedCount = 0;

  for (const rawItem of rawList) {
    const parsed = AvailableModelItemSchema.safeParse(rawItem);
    if (!parsed.success) {
      skippedCount += 1;
      continue;
    }
    const id = parsed.data.id ?? parsed.data.slug ?? parsed.data.name;
    if (!id) {
      skippedCount += 1;
      continue;
    }
    entries.push({
      id,
      object: parsed.data.object,
      owned_by: parsed.data.owned_by,
      aggregate_groups: parsed.data.aggregate_groups as
        | AvailableModelAggregateGroup[]
        | undefined,
    });
  }

  return {
    ok: true,
    data: {
      object: envelope.data.object,
      entries,
      skippedCount,
      aggregate_incomplete: Boolean(envelope.data.aggregate_incomplete),
      aggregate_incomplete_group_ids:
        envelope.data.aggregate_incomplete_group_ids ?? [],
    },
  };
}

const EXPLANATORY_EMPTY_FINISH_REASONS = new Set([
  "length",
  "content_filter",
  "tool_calls",
  "function_call",
]);

function hasMeaningfulTextContent(
  content: string | Array<{ type?: string; text?: string }> | null | undefined,
): boolean {
  if (typeof content === "string") {
    return content.length > 0;
  }
  if (Array.isArray(content)) {
    return content.some((part) => typeof part.text === "string" && part.text.length > 0);
  }
  return false;
}

export function validateChatCompletionPayload(
  payload: unknown,
): { ok: true; data: ChatCompletionResponse } | { ok: false; error: string } {
  const embeddedError = extractEmbeddedUpstreamError(payload);
  if (embeddedError) {
    return { ok: false, error: embeddedError };
  }

  const parsed = ChatCompletionResponseSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Upstream chat response missing valid non-empty choices array.",
    };
  }

  const firstChoice = parsed.data.choices[0];
  const msg = firstChoice?.message;
  if (!msg) {
    return {
      ok: false,
      error: "Upstream chat response choice is missing message object.",
    };
  }

  const hasText = hasMeaningfulTextContent(msg.content);
  const hasRefusal = typeof msg.refusal === "string" && msg.refusal.trim().length > 0;
  const hasReasoning =
    typeof msg.reasoning_content === "string" &&
    msg.reasoning_content.trim().length > 0;
  const finishReason = firstChoice.finish_reason ?? undefined;
  const hasExplanatoryFinish =
    typeof finishReason === "string" &&
    EXPLANATORY_EMPTY_FINISH_REASONS.has(finishReason);

  // Reject completely empty `{ message: {} }` / `{ content: null }` objects that carry
  // no text, no refusal, no reasoning, and no truncation/filter explanation.
  if (!hasText && !hasRefusal && !hasReasoning && !hasExplanatoryFinish) {
    return {
      ok: false,
      error: "Upstream chat response returned an empty message with no content, refusal, or truncation reason.",
    };
  }

  return { ok: true, data: parsed.data as ChatCompletionResponse };
}
