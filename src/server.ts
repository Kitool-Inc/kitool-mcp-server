import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import {
  KitoolApiError,
  KitoolClient,
  KitoolClientOptions,
  inferProviderFromModelId,
} from "./client.js";
import {
  KitoolConfig,
  getConfiguredProviderKeyEnvNames,
  sanitizeUrlForLog,
} from "./config.js";
import {
  calculateTokenCost,
  formatAvailableModelsMarkdown,
  formatBudgetUsd,
  formatModelDetailMarkdown,
  formatModelListMarkdown,
  formatPricingSummary,
  formatSignedSavingsPercent,
  formatTokens,
  formatUnitPriceUsd,
  getModelTokenPriceRange,
  resolveChannelGroup,
} from "./formatting.js";
import { AskModelResult, KitoolGroup, KitoolModel } from "./types.js";
import { getPackageVersion } from "./version.js";

export * from "./client.js";
export * from "./config.js";
export * from "./formatting.js";
export * from "./redact.js";
export * from "./schemas.js";
export * from "./types.js";
export * from "./version.js";

export interface CreateKitoolMcpServerOptions extends KitoolClientOptions {
  client?: KitoolClient;
}

export interface KitoolMcpServerBundle {
  server: McpServer;
  client: KitoolClient;
  config: KitoolConfig;
}

function toToolErrorResult(client: KitoolClient, error: unknown) {
  const raw =
    error instanceof KitoolApiError || error instanceof Error
      ? error.message
      : String(error);

  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `Error: ${client.sanitizeText(raw, 280)}`,
      },
    ],
  };
}

function compareNullableNumbers(
  a: number | undefined,
  b: number | undefined,
  direction: "asc" | "desc",
): number {
  const aValid = typeof a === "number" && Number.isFinite(a);
  const bValid = typeof b === "number" && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return direction === "asc" ? a - b : b - a;
}

function sortModels(models: KitoolModel[], sortBy?: string): KitoolModel[] {
  if (!sortBy) {
    return models;
  }
  const copy = [...models];
  switch (sortBy) {
    case "input_price":
      return copy.sort((a, b) =>
        compareNullableNumbers(
          getModelTokenPriceRange(a)?.minInput ?? a.pricing?.input ?? a.pricing?.min_price,
          getModelTokenPriceRange(b)?.minInput ?? b.pricing?.input ?? b.pricing?.min_price,
          "asc",
        ),
      );
    case "output_price":
      return copy.sort((a, b) =>
        compareNullableNumbers(
          getModelTokenPriceRange(a)?.minOutput ?? a.pricing?.output ?? a.pricing?.max_price,
          getModelTokenPriceRange(b)?.minOutput ?? b.pricing?.output ?? b.pricing?.max_price,
          "asc",
        ),
      );
    case "savings_percent":
      return copy.sort((a, b) =>
        compareNullableNumbers(
          a.pricing?.savings_percent,
          b.pricing?.savings_percent,
          "desc",
        ),
      );
    case "context_length":
      return copy.sort((a, b) =>
        compareNullableNumbers(a.context_length, b.context_length, "desc"),
      );
    case "release_date":
      return copy.sort((a, b) =>
        (b.metadata?.release_date ?? "").localeCompare(
          a.metadata?.release_date ?? "",
        ),
      );
    default:
      return copy;
  }
}

function formatChannelLabel(result: Pick<AskModelResult, "actualGroupId" | "actualGroupName">): string | undefined {
  if (result.actualGroupName && typeof result.actualGroupId === "number") {
    return `${result.actualGroupName} (#${result.actualGroupId})`;
  }
  if (typeof result.actualGroupId === "number") {
    return `Group #${result.actualGroupId}`;
  }
  return undefined;
}

function formatRoutingLabel(
  result: Pick<
    AskModelResult,
    "attemptedGroups" | "attemptedGroupIds" | "attemptedGroupLabels"
  >,
): string | undefined {
  const attempts = result.attemptedGroups;
  if (!attempts?.length) {
    return undefined;
  }
  if (attempts.length === 1 && !attempts[0]?.status) {
    return "Automatic";
  }

  const trail = (
    result.attemptedGroupLabels ??
    attempts.map((a) => (a.status ? `#${a.groupId} [${a.status}]` : `#${a.groupId}`))
  ).join(" → ");

  const priorAttempts = attempts.slice(0, -1);
  const allPriorUnavailable =
    priorAttempts.length > 0 &&
    priorAttempts.every((a) => a.status === "unavailable");

  if (allPriorUnavailable) {
    return `Skipped unavailable (${trail})`;
  }
  return `Failover (${trail})`;
}

function formatUsageMeta(usage?: AskModelResult["usage"]): string | undefined {
  if (!usage) {
    return undefined;
  }
  const hasIn = typeof usage.prompt_tokens === "number";
  const hasOut = typeof usage.completion_tokens === "number";
  if (hasIn && hasOut) {
    return `Tokens: ${usage.prompt_tokens} in / ${usage.completion_tokens} out`;
  }
  if (typeof usage.total_tokens === "number") {
    return `Total tokens: ${usage.total_tokens} (in/out breakdown unavailable)`;
  }
  return undefined;
}

function formatUsageCell(usage?: AskModelResult["usage"]): string {
  if (!usage) {
    return "-";
  }
  const hasIn = typeof usage.prompt_tokens === "number";
  const hasOut = typeof usage.completion_tokens === "number";
  if (hasIn && hasOut) {
    return `${usage.prompt_tokens} / ${usage.completion_tokens}`;
  }
  if (typeof usage.total_tokens === "number") {
    return `${usage.total_tokens} total`;
  }
  return "-";
}

function formatAskCostMeta(result: AskModelResult): string | undefined {
  if (typeof result.actualCostUsd === "number") {
    return `Actual Cost: ${formatBudgetUsd(result.actualCostUsd, { perRequest: true })}`;
  }
  if (typeof result.estimatedCostUsd === "number") {
    if (result.costBasis === "actual-channel") {
      const ch = formatChannelLabel(result);
      return `Est. Cost${ch ? ` (${ch})` : " (actual channel)"}: ${formatBudgetUsd(result.estimatedCostUsd, { perRequest: true })}`;
    }
    if (
      result.costBasis === "channel-range" &&
      typeof result.estimatedCostMaxUsd === "number"
    ) {
      return `Est. Cost (lowest–highest channel): ${formatBudgetUsd(result.estimatedCostUsd, { perRequest: true })}–${formatBudgetUsd(result.estimatedCostMaxUsd, { perRequest: true })}`;
    }
    return `Est. Cost (catalog rate): ${formatBudgetUsd(result.estimatedCostUsd, { perRequest: true })}`;
  }
  return undefined;
}

function formatAnswerBody(result: {
  content: string;
  refusal?: string;
  reasoningContent?: string;
  finishReason?: string | null;
}): string {
  const parts: string[] = [];

  if (result.refusal) {
    parts.push(`[Model refusal]: ${result.refusal}`);
  }
  if (result.content) {
    parts.push(result.content);
  } else if (!result.refusal && result.reasoningContent) {
    parts.push(
      "[Model returned reasoning tokens without final text; consider increasing max_tokens.]",
    );
  } else if (!result.refusal) {
    parts.push("(Model returned empty text content.)");
  }

  if (result.finishReason === "length") {
    parts.push("", "_Note: Output was truncated due to max_tokens (finish_reason=length)._");
  } else if (result.finishReason === "content_filter") {
    parts.push("", "_Note: Output stopped by upstream content filter (finish_reason=content_filter)._");
  }

  return parts.join("\n");
}

export function createKitoolMcpServer(
  options: CreateKitoolMcpServerOptions = {},
): KitoolMcpServerBundle {
  const client = options.client ?? new KitoolClient(options);
  const version = getPackageVersion();

  const server = new McpServer(
    {
      name: "kitool-mcp-server",
      version,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
        prompts: {},
      },
    },
  );

  // 1. list_models (public platform catalog)
  server.registerTool(
    "list_models",
    {
      title: "List Kitool Platform Models",
      description:
        "List and filter all AI models available on the Kitool platform (/api/v1/models). Returns a Markdown table with model ID, provider, type, context length, min–max USD pricing across channel groups, and capabilities, truncated to 30 rows by default (max 100). Read-only, unauthenticated, zero cost, cached 5 minutes. Use list_available_models to check which models your active Kitool API key is authorized to call.",
      inputSchema: z.object({
        provider: z
          .string()
          .optional()
          .describe(
            "Filter by provider slug (e.g. 'openai', 'anthropic', 'gemini', 'grok', 'deepseek', 'qwen', 'glm', 'kimi', 'wan'). Case-insensitive.",
          ),
        type: z
          .enum(["chat", "image", "video"])
          .optional()
          .describe("Filter by model modality type: 'chat', 'image', or 'video'."),
        capability: z
          .enum(["reasoning", "tool_call", "structured_output", "open_weights"])
          .optional()
          .describe("Filter models that support a specific capability."),
        input_modality: z
          .enum(["text", "image", "pdf", "audio", "video"])
          .optional()
          .describe("Filter models that accept a specific input modality."),
        query: z
          .string()
          .optional()
          .describe(
            "Substring search across model id, display name, canonical_id, provider, or family.",
          ),
        include_deprecated: z
          .boolean()
          .optional()
          .default(false)
          .describe("Include models marked as deprecated (default: false)."),
        sort_by: z
          .enum([
            "input_price",
            "output_price",
            "savings_percent",
            "context_length",
            "release_date",
          ])
          .optional()
          .describe("Optional sort order (price sorts by lowest channel rate)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .default(30)
          .describe("Maximum number of rows to return (1-100, default: 30)."),
        refresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 5-minute catalog cache and fetch live data."),
      }),
      annotations: {
        title: "List Kitool Platform Models",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (
      {
        provider,
        type,
        capability,
        input_modality,
        query,
        include_deprecated,
        sort_by,
        limit,
        refresh,
      },
      ctx,
    ) => {
      try {
        const catalog = await client.getModelsCatalog({
          refresh,
          signal: ctx.mcpReq.signal,
        });
        let filtered = catalog.data;

        if (!include_deprecated) {
          filtered = filtered.filter((m) => m.metadata?.status !== "deprecated");
        }
        if (provider) {
          const p = provider.trim().toLowerCase();
          filtered = filtered.filter(
            (m) =>
              m.provider.toLowerCase() === p ||
              (m.owned_by?.toLowerCase() ?? "") === p,
          );
        }
        if (type) {
          filtered = filtered.filter((m) => m.type === type);
        }
        if (capability) {
          filtered = filtered.filter((m) => {
            if (capability === "open_weights") {
              return Boolean(m.metadata?.open_weights);
            }
            return Boolean(m.capabilities?.[capability]);
          });
        }
        if (input_modality) {
          filtered = filtered.filter((m) =>
            m.architecture?.input_modalities?.includes(input_modality),
          );
        }
        if (query) {
          const q = query.trim().toLowerCase();
          filtered = filtered.filter((m) =>
            [
              m.id,
              m.name,
              m.canonical_id,
              m.provider,
              m.owned_by,
              m.metadata?.family,
            ]
              .filter(Boolean)
              .some((field) => field!.toLowerCase().includes(q)),
          );
        }

        const sorted = sortModels(filtered, sort_by);
        const shown = sorted.slice(0, limit);

        const markdown = formatModelListMarkdown(shown, {
          totalCatalog: catalog.data.length,
          matchedCount: sorted.length,
          limit,
          updatedAt: catalog.updated_at,
          baseUrl: client.config.baseUrl,
        });

        return {
          content: [{ type: "text", text: client.redactOutputSecrets(markdown) }],
        };
      } catch (error) {
        return toToolErrorResult(client, error);
      }
    },
  );

  // 2. list_available_models (authenticated per-key / aggregate key catalog)
  server.registerTool(
    "list_available_models",
    {
      title: "List Models Authorized for Your Key",
      description:
        "Query GET /v1/models using your configured Kitool API key (recommended: a single Kitool Aggregate Key in KITOOL_API_KEY) to list only the models your key is authorized to call, along with aggregate channel groups in priority order, incomplete-catalog warnings if any group temporarily failed, and channel-scoped USD pricing. Read-only and zero token billing; requires KITOOL_API_KEY (or optional key_provider for a provider-specific key).",
      inputSchema: z.object({
        provider: z
          .string()
          .optional()
          .describe("Filter authorized models by provider slug (case-insensitive)."),
        type: z
          .enum(["chat", "image", "video"])
          .optional()
          .describe("Filter authorized models by type (matched via public catalog metadata)."),
        query: z
          .string()
          .optional()
          .describe("Substring search across authorized model IDs, owned_by, or aggregate group names."),
        key_provider: z
          .string()
          .optional()
          .describe(
            "Optional provider key selector (e.g. 'openai', 'gemini') if inspecting a provider-specific KITOOL_<PROVIDER>_API_KEY instead of KITOOL_API_KEY.",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .default(50)
          .describe("Maximum number of authorized models to display (1-100, default: 50)."),
      }),
      annotations: {
        title: "List Models Authorized for Your Key",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ provider, type, query, key_provider, limit }, ctx) => {
      try {
        const available = await client.getAvailableModels({
          keyProvider: key_provider,
          signal: ctx.mcpReq.signal,
        });

        // Enrich with public catalog metadata when reachable (non-fatal if unavailable).
        const catalogById = new Map<string, KitoolModel>();
        let catalogAvailable = false;
        try {
          const catalog = await client.getModelsCatalog({
            signal: ctx.mcpReq.signal,
          });
          catalogAvailable = true;
          for (const m of catalog.data) {
            catalogById.set(m.id.toLowerCase(), m);
            if (m.canonical_id) {
              catalogById.set(m.canonical_id.toLowerCase(), m);
            }
          }
        } catch (error) {
          if (error instanceof KitoolApiError && error.code === "CANCELLED") {
            throw error;
          }
        }

        let filtered = available.data;
        if (provider) {
          const p = provider.trim().toLowerCase();
          filtered = filtered.filter((entry) => {
            const meta = catalogById.get(entry.id.toLowerCase());
            const inferred = inferProviderFromModelId(entry.id);
            return (
              meta?.provider.toLowerCase() === p ||
              (meta?.owned_by?.toLowerCase() ?? "") === p ||
              (entry.owned_by?.toLowerCase() ?? "") === p ||
              inferred === p
            );
          });
        }

        let skippedTypeFilter: string | undefined;
        if (type) {
          if (catalogAvailable) {
            filtered = filtered.filter((entry) => {
              const meta = catalogById.get(entry.id.toLowerCase());
              // Keep models not yet indexed in public catalog instead of silently hiding authorized entries.
              return meta ? meta.type === type : true;
            });
          } else {
            skippedTypeFilter = type;
          }
        }

        if (query) {
          const q = query.trim().toLowerCase();
          filtered = filtered.filter((entry) => {
            const meta = catalogById.get(entry.id.toLowerCase());
            const groupNames = entry.aggregate_groups?.map((g) => g.name) ?? [];
            return [entry.id, entry.owned_by, meta?.name, meta?.provider, ...groupNames]
              .filter(Boolean)
              .some((field) => field!.toLowerCase().includes(q));
          });
        }

        const shown = filtered.slice(0, limit);
        const markdown = formatAvailableModelsMarkdown(available, catalogById, {
          shown,
          matchedCount: filtered.length,
          limit,
          baseUrl: client.config.baseUrl,
          catalogAvailable,
          skippedTypeFilter,
          providerKeyOverrides: getConfiguredProviderKeyEnvNames(client.config),
        });

        return {
          content: [{ type: "text", text: client.redactOutputSecrets(markdown) }],
        };
      } catch (error) {
        return toToolErrorResult(client, error);
      }
    },
  );

  // 3. get_model
  server.registerTool(
    "get_model",
    {
      title: "Get Kitool Model Details",
      description:
        "Retrieve full live specifications for a single Kitool model in Markdown: supported protocol endpoints, USD price range across all channel groups, official rate comparison, prompt-cache rates, dynamic time-of-day windows and rates when applicable, and channel group IDs. Read-only, unauthenticated, zero cost; returns close-match suggestions if not found.",
      inputSchema: z.object({
        model: z
          .string()
          .min(1)
          .describe("Model ID, canonical ID, or display name."),
        refresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 5-minute catalog cache and fetch live data."),
      }),
      annotations: {
        title: "Get Kitool Model Details",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ model, refresh }, ctx) => {
      try {
        const catalog = await client.getModelsCatalog({
          refresh,
          signal: ctx.mcpReq.signal,
        });
        const q = model.trim().toLowerCase();
        const found =
          catalog.data.find((m) => m.id.toLowerCase() === q) ??
          catalog.data.find((m) => m.canonical_id?.toLowerCase() === q) ??
          catalog.data.find((m) => m.name.toLowerCase() === q);

        if (!found) {
          const suggestions = catalog.data
            .filter(
              (m) =>
                m.id.toLowerCase().includes(q) ||
                m.name.toLowerCase().includes(q) ||
                m.provider.toLowerCase().includes(q),
            )
            .slice(0, 8)
            .map((m) => `\`${m.id}\` (${m.provider})`)
            .join(", ");

          return {
            isError: true,
            content: [
              {
                type: "text",
                text: suggestions
                  ? `Model "${model}" was not found in the Kitool catalog. Closest matches: ${suggestions}. Use list_models to browse all models.`
                  : `Model "${model}" was not found in the Kitool catalog. Use list_models to inspect available model IDs.`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text: client.redactOutputSecrets(
                formatModelDetailMarkdown(found, client.config.baseUrl),
              ),
            },
          ],
        };
      } catch (error) {
        return toToolErrorResult(client, error);
      }
    },
  );

  // 4. compare_models
  server.registerTool(
    "compare_models",
    {
      title: "Compare Kitool Models & Costs",
      description:
        "Compare 2 to 6 Kitool models side by side in Markdown across USD pricing, savings/delta vs. official rates, context/output limits, capabilities, and release dates. Shows lowest–highest channel group price ranges by default, or exact rates when optional channel `group` is specified. Optionally estimates per-request and monthly USD spend for token-billed chat models (non-token image/video models are marked N/A; dynamic time-of-day models use current snapshot rates). Read-only, unauthenticated, zero cost.",
      inputSchema: z.object({
        models: z
          .array(z.string().min(1))
          .min(2)
          .max(6)
          .describe("List of 2 to 6 Kitool model IDs or canonical IDs to compare."),
        group: z
          .string()
          .optional()
          .describe(
            "Optional channel group ID or name substring applied to models that have a matching group. Omit to show min–max channel ranges.",
          ),
        estimated_input_tokens: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Optional input tokens per request to estimate USD spend for token-billed chat models.",
          ),
        estimated_output_tokens: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Optional output tokens per request to estimate USD spend for token-billed chat models.",
          ),
        requests_per_month: z
          .number()
          .int()
          .min(1)
          .optional()
          .default(1000)
          .describe(
            "Monthly request count used when estimating monthly spend (default: 1000). Only applied when token counts are given.",
          ),
        refresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 5-minute catalog cache and fetch live data."),
      }),
      annotations: {
        title: "Compare Kitool Models & Costs",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (
      {
        models,
        group,
        estimated_input_tokens,
        estimated_output_tokens,
        requests_per_month,
        refresh,
      },
      ctx,
    ) => {
      try {
        const catalog = await client.getModelsCatalog({
          refresh,
          signal: ctx.mcpReq.signal,
        });
        const resolved: Array<{
          model: KitoolModel;
          selectedGroup?: KitoolGroup;
          groupNote?: string;
        }> = [];
        const missing: string[] = [];

        for (const requested of models) {
          const q = requested.trim().toLowerCase();
          const match =
            catalog.data.find((m) => m.id.toLowerCase() === q) ??
            catalog.data.find((m) => m.canonical_id?.toLowerCase() === q) ??
            catalog.data.find((m) => m.name.toLowerCase() === q);
          if (match) {
            const grpRes = resolveChannelGroup(match, group);
            resolved.push({
              model: match,
              selectedGroup: grpRes.matched,
              groupNote: grpRes.error,
            });
          } else {
            missing.push(requested);
          }
        }

        if (resolved.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: `None of the requested models were found in the Kitool catalog: ${missing.join(", ")}. Call list_models to see valid IDs.`,
              },
            ],
          };
        }

        const lines: string[] = [
          "# Kitool Model Comparison",
          "",
          "| Model | Provider | Channel Basis | Context / Max Out | Pricing (USD) | vs. Official | Capabilities | Released |",
          "| --- | --- | --- | --- | --- | --- | --- | --- |",
        ];

        const groupNotes: string[] = [];
        let hasDynamicPricing = false;

        for (const entry of resolved) {
          const m = entry.model;
          if (m.pricing?.time_pricing?.enabled) {
            hasDynamicPricing = true;
          }
          if (entry.groupNote) {
            groupNotes.push(entry.groupNote);
          }

          const caps: string[] = [];
          if (m.capabilities?.reasoning) caps.push("reasoning");
          if (m.capabilities?.tool_call) caps.push("tools");
          if (m.capabilities?.structured_output) caps.push("json");
          if (m.metadata?.open_weights) caps.push("open-weights");

          let channelBasis = "single channel";
          let pricingCell = formatPricingSummary(m.pricing, m.groups);
          let vsOfficialCell = "-";

          if (
            entry.selectedGroup?.pricing &&
            typeof entry.selectedGroup.pricing.input === "number" &&
            typeof entry.selectedGroup.pricing.output === "number"
          ) {
            channelBasis = `${entry.selectedGroup.name} (#${entry.selectedGroup.id})`;
            pricingCell = `${formatUnitPriceUsd(entry.selectedGroup.pricing.input)} in / ${formatUnitPriceUsd(entry.selectedGroup.pricing.output)} out per 1M`;
            if (
              typeof m.pricing?.official_input === "number" &&
              m.pricing.official_input > 0
            ) {
              const pct =
                ((m.pricing.official_input - entry.selectedGroup.pricing.input) /
                  m.pricing.official_input) *
                100;
              vsOfficialCell = formatSignedSavingsPercent(pct);
            }
          } else {
            const range = getModelTokenPriceRange(m);
            if (range?.hasMultipleTiers) {
              channelBasis = `min–max (${range.tierCount} groups)`;
              if (
                typeof m.pricing?.official_input === "number" &&
                m.pricing.official_input > 0
              ) {
                const maxPct =
                  ((m.pricing.official_input - range.minInput) /
                    m.pricing.official_input) *
                  100;
                const minPct =
                  ((m.pricing.official_input - range.maxInput) /
                    m.pricing.official_input) *
                  100;
                vsOfficialCell = `${formatSignedSavingsPercent(minPct)} to ${formatSignedSavingsPercent(maxPct)}`;
              }
            } else if (typeof m.pricing?.savings_percent === "number") {
              vsOfficialCell = formatSignedSavingsPercent(m.pricing.savings_percent);
            }
          }

          lines.push(
            `| \`${m.id}\` | ${m.provider} | ${channelBasis} | ${formatTokens(m.context_length)} / ${formatTokens(m.max_output_tokens)} | ${pricingCell} | ${vsOfficialCell} | ${caps.join(", ") || "-"} | ${m.metadata?.release_date ?? "-"} |`,
          );
        }

        const hasCostEstimate =
          typeof estimated_input_tokens === "number" ||
          typeof estimated_output_tokens === "number";

        if (hasCostEstimate) {
          const inTok = estimated_input_tokens ?? 0;
          const outTok = estimated_output_tokens ?? 0;
          lines.push(
            "",
            `## Estimated Spend (${inTok.toLocaleString("en-US")} input + ${outTok.toLocaleString("en-US")} output tokens/req × ${requests_per_month.toLocaleString("en-US")} req/month)`,
            "",
            "| Model | Channel Basis | Est. Kitool / Req | Est. Kitool / Month | Official / Month | Est. Delta vs. Official / Month |",
            "| --- | --- | --- | --- | --- | --- |",
          );

          for (const entry of resolved) {
            const m = entry.model;
            const perReq = calculateTokenCost(
              m,
              { inputTokens: inTok, outputTokens: outTok },
              { group: entry.selectedGroup },
            );

            if (perReq.basis === "unavailable") {
              lines.push(
                `| \`${m.id}\` | ${m.type} (non-token billing) | N/A | N/A | N/A | N/A |`,
              );
              continue;
            }

            const basisLabel =
              perReq.selectedGroup ??
              (perReq.basis === "channel-range"
                ? "lowest–highest group"
                : "catalog rate");

            const perReqStr =
              perReq.basis === "channel-range" &&
              typeof perReq.kitoolMaxCostUsd === "number"
                ? `${formatBudgetUsd(perReq.kitoolCostUsd, { perRequest: true })}–${formatBudgetUsd(perReq.kitoolMaxCostUsd, { perRequest: true })}`
                : formatBudgetUsd(perReq.kitoolCostUsd, { perRequest: true });

            const minMonth =
              typeof perReq.kitoolCostUsd === "number"
                ? perReq.kitoolCostUsd * requests_per_month
                : undefined;
            const maxMonth =
              typeof perReq.kitoolMaxCostUsd === "number"
                ? perReq.kitoolMaxCostUsd * requests_per_month
                : undefined;
            const officialMonth =
              typeof perReq.officialCostUsd === "number"
                ? perReq.officialCostUsd * requests_per_month
                : undefined;

            const monthStr =
              perReq.basis === "channel-range" && typeof maxMonth === "number"
                ? `${formatBudgetUsd(minMonth)}–${formatBudgetUsd(maxMonth)}`
                : formatBudgetUsd(minMonth);

            let deltaStr = "N/A";
            if (typeof officialMonth === "number" && typeof minMonth === "number") {
              if (perReq.basis === "channel-range" && typeof maxMonth === "number") {
                const lowGroupDelta = officialMonth - maxMonth;
                const bestGroupDelta = officialMonth - minMonth;
                const formatDelta = (d: number, pct?: number) =>
                  d >= 0
                    ? `${formatBudgetUsd(d)} saved (${formatSignedSavingsPercent(pct)})`
                    : `${formatBudgetUsd(Math.abs(d))} more (${formatSignedSavingsPercent(pct)})`;
                deltaStr = `${formatDelta(lowGroupDelta, perReq.minSavingsPercent)} to ${formatDelta(bestGroupDelta, perReq.savingsPercent)}`;
              } else {
                const delta = officialMonth - minMonth;
                deltaStr =
                  delta >= 0
                    ? `${formatBudgetUsd(delta)} saved (${formatSignedSavingsPercent(perReq.savingsPercent)})`
                    : `${formatBudgetUsd(Math.abs(delta))} more than official (${formatSignedSavingsPercent(perReq.savingsPercent)})`;
              }
            }

            lines.push(
              `| \`${m.id}\` | ${basisLabel} | ${perReqStr} | ${monthStr} | ${formatBudgetUsd(officialMonth)} | ${deltaStr} |`,
            );
          }

          lines.push(
            "",
            "_Assumptions: Estimates are uncached token costs (not exact invoices). Multi-group models without an explicit `group` evaluate every channel group independently and show true min–max estimates._",
          );
          if (hasDynamicPricing) {
            lines.push(
              "_Dynamic time-of-day note: Models with peak/off-peak pricing use the active catalog snapshot rate (already multiplied); see `get_model` for off-peak windows._",
            );
          }
        }

        if (groupNotes.length > 0) {
          lines.push("", `Group selection notes: ${groupNotes.join(" ")}`);
        }
        if (missing.length > 0) {
          lines.push(
            "",
            `Not found in catalog: ${missing.map((id) => `\`${id}\``).join(", ")}.`,
          );
        }

        lines.push("", `Live pricing & model plaza: ${sanitizeUrlForLog(client.config.baseUrl)}/pricing`);

        return {
          content: [{ type: "text", text: client.redactOutputSecrets(lines.join("\n")) }],
        };
      } catch (error) {
        return toToolErrorResult(client, error);
      }
    },
  );

  // 5. ask_model
  server.registerTool(
    "ask_model",
    {
      title: "Ask a Kitool AI Model",
      description:
        "Send a prompt to a Kitool chat model via POST /v1/chat/completions and return its answer with latency, actual channel/routing from X-Kitool-Group-ID when returned, token usage, and cost (actual API cost if returned, exact matched channel estimate, or fallback channel range). Sends prompt data externally and incurs pay-as-you-go charges on your Kitool balance. Requires KITOOL_API_KEY (recommended: a single Kitool Aggregate Key) or a matching provider-specific key.",
      inputSchema: z.object({
        model: z
          .string()
          .min(1)
          .describe(
            "Kitool chat model ID (use list_available_models to see models authorized for your key).",
          ),
        prompt: z
          .string()
          .min(1)
          .describe("Prompt text sent to the external model."),
        system_prompt: z
          .string()
          .optional()
          .describe("Optional system instruction."),
        temperature: z
          .number()
          .min(0)
          .max(2)
          .optional()
          .describe("Optional sampling temperature (0.0 to 2.0)."),
        max_tokens: z
          .number()
          .int()
          .min(1)
          .max(1_048_576)
          .optional()
          .describe(
            "Optional maximum output tokens (validated against the model's live max_output_tokens when available).",
          ),
        reasoning_effort: z
          .enum(["minimal", "low", "medium", "high", "xhigh", "max"])
          .optional()
          .describe(
            "Optional reasoning effort for models that support it (validated against live catalog capabilities).",
          ),
      }),
      annotations: {
        title: "Ask a Kitool AI Model",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (
      {
        model,
        prompt,
        system_prompt,
        temperature,
        max_tokens,
        reasoning_effort,
      },
      ctx,
    ) => {
      try {
        const result = await client.askModel({
          model,
          prompt,
          systemPrompt: system_prompt,
          temperature,
          maxTokens: max_tokens,
          reasoningEffort: reasoning_effort,
          signal: ctx.mcpReq.signal,
        });

        const metaParts: string[] = [`Model: \`${result.resolvedModel}\``];

        const channelLabel = formatChannelLabel(result);
        if (channelLabel) {
          metaParts.push(`Channel: ${channelLabel}`);
        }
        const routingLabel = formatRoutingLabel(result);
        if (routingLabel) {
          metaParts.push(`Routing: ${routingLabel}`);
        }

        metaParts.push(`Latency: ${result.latencyMs}ms`);

        const usageLabel = formatUsageMeta(result.usage);
        if (usageLabel) {
          metaParts.push(usageLabel);
        }

        const costLabel = formatAskCostMeta(result);
        if (costLabel) {
          metaParts.push(costLabel);
        } else if (result.usage) {
          metaParts.push("Est. Cost: N/A");
        }
        if (result.finishReason) {
          metaParts.push(`Finish: ${result.finishReason}`);
        }

        const rendered = client.redactOutputSecrets(
          [`> ${metaParts.join(" | ")}`, "", formatAnswerBody(result)].join("\n"),
        );

        return {
          content: [{ type: "text", text: rendered }],
        };
      } catch (error) {
        return toToolErrorResult(client, error);
      }
    },
  );

  // 6. compare_answers
  server.registerTool(
    "compare_answers",
    {
      title: "Compare Answers Across Models",
      description:
        "Send the same prompt concurrently to 2 to 5 distinct Kitool chat models and return answers side by side with actual channel attribution, latency, token usage, and cost coverage. Resolves model aliases (model ID, canonical ID, display name) before calling to prevent duplicate billable requests. Sends prompt data externally and incurs pay-as-you-go charges for every model invoked. Works seamlessly with one Kitool Aggregate Key in KITOOL_API_KEY (or provider-specific keys). Partial failures are isolated.",
      inputSchema: z.object({
        models: z
          .array(z.string().min(1))
          .min(2)
          .max(5)
          .describe("2 to 5 distinct Kitool chat model IDs to query in parallel."),
        prompt: z
          .string()
          .min(1)
          .describe("Prompt sent identically to each model."),
        system_prompt: z
          .string()
          .optional()
          .describe("Optional shared system instruction."),
        temperature: z
          .number()
          .min(0)
          .max(2)
          .optional()
          .describe("Optional sampling temperature (0.0 to 2.0)."),
        max_tokens: z
          .number()
          .int()
          .min(1)
          .max(1_048_576)
          .optional()
          .describe("Optional maximum output tokens per model."),
      }),
      annotations: {
        title: "Compare Answers Across Models",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ models, prompt, system_prompt, temperature, max_tokens }, ctx) => {
      // Fast-fail with 0 network calls when zero keys are configured
      if (!client.hasAnyApiKey()) {
        return toToolErrorResult(
          client,
          new KitoolApiError(
            "Missing Kitool API key. Set KITOOL_API_KEY (recommended: a single Kitool Aggregate Key from https://kitool.ai/keys) before calling compare_answers.",
            { status: 401, code: "MISSING_API_KEY" },
          ),
        );
      }

      // Resolve all aliases against a single non-empty catalog snapshot BEFORE sending any
      // billable chat POSTs. Fail closed on outages, empty catalogs, or uncatalogued/malformed
      // models so aliases like ["gemini-4-neon", "google/gemini-4-neon"] can never double-bill.
      let catalogModels: KitoolModel[];
      try {
        const catalog = await client.getModelsCatalog({ signal: ctx.mcpReq.signal });
        catalogModels = catalog.data;
      } catch (error) {
        if (error instanceof KitoolApiError && error.code === "CANCELLED") {
          return toToolErrorResult(client, error);
        }
        const detail =
          error instanceof Error ? client.sanitizeText(error.message, 160) : String(error);
        return toToolErrorResult(
          client,
          new KitoolApiError(
            `Cannot verify model aliases before parallel billing because /api/v1/models is temporarily unavailable (${detail}). Retry shortly, or use ask_model for a single direct call.`,
            { code: "CATALOG_UNAVAILABLE" },
          ),
        );
      }

      if (catalogModels.length === 0) {
        return toToolErrorResult(
          client,
          new KitoolApiError(
            "Cannot verify model aliases before parallel billing because /api/v1/models returned an empty catalog. Retry shortly, or use ask_model for a single direct call.",
            { code: "CATALOG_UNAVAILABLE" },
          ),
        );
      }

      const resolvedEntries = models.map((rawModel) => {
        const q = rawModel.trim().toLowerCase();
        const found =
          catalogModels.find((m) => m.id.toLowerCase() === q) ??
          catalogModels.find((m) => m.canonical_id?.toLowerCase() === q) ??
          catalogModels.find((m) => m.name.toLowerCase() === q);
        return {
          rawModel: rawModel.trim(),
          canonicalKey: found ? found.id.toLowerCase() : q,
          modelMeta: found ?? null,
        };
      });

      const unresolvedModels = resolvedEntries
        .filter((e) => e.modelMeta === null)
        .map((e) => e.rawModel);
      if (unresolvedModels.length > 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error: Cannot verify model aliases for uncatalogued model(s) in compare_answers (${unresolvedModels.map((m) => `"${m}"`).join(", ")}). Use list_available_models or list_models to pick verified catalog model IDs, or call ask_model for a single custom model.`,
            },
          ],
        };
      }

      const seen = new Map<string, string>();
      const duplicateNotes: string[] = [];
      for (const entry of resolvedEntries) {
        const firstSeen = seen.get(entry.canonicalKey);
        if (firstSeen) {
          duplicateNotes.push(
            `"${entry.rawModel}" duplicates "${firstSeen}" (resolved to \`${entry.canonicalKey}\`)`,
          );
        } else {
          seen.set(entry.canonicalKey, entry.rawModel);
        }
      }

      if (duplicateNotes.length > 0) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Error: Duplicate models detected in compare_answers (${duplicateNotes.join("; ")}). Provide 2 to 5 distinct models to avoid duplicate billable requests.`,
            },
          ],
        };
      }

      const settled = await Promise.allSettled(
        resolvedEntries.map((entry) =>
          client.askModel({
            model: entry.modelMeta?.id ?? entry.rawModel,
            prompt,
            systemPrompt: system_prompt,
            temperature,
            maxTokens: max_tokens,
            signal: ctx.mcpReq.signal,
            resolvedModelMeta: entry.modelMeta,
          }),
        ),
      );

      let successCount = 0;
      let costCoveredCount = 0;
      let totalMinCost = 0;
      let totalMaxCost = 0;
      let hasRangeCost = false;

      const hasAnyChannel = settled.some(
        (o) => o.status === "fulfilled" && Boolean(formatChannelLabel(o.value)),
      );

      const lines: string[] = [
        `# Multi-Model Answer Comparison (${models.length} models)`,
        "",
        hasAnyChannel
          ? "| Model | Status | Channel | Latency | Tokens (in/out) | Cost (USD) |"
          : "| Model | Status | Latency | Tokens (in/out) | Cost (USD) |",
        hasAnyChannel
          ? "| --- | --- | --- | --- | --- | --- |"
          : "| --- | --- | --- | --- | --- |",
      ];

      const answerBlocks: string[] = [];

      settled.forEach((outcome, idx) => {
        const requested = models[idx] ?? `model-${idx + 1}`;
        if (outcome.status === "fulfilled") {
          successCount += 1;
          const r = outcome.value;
          const tokenStr = formatUsageCell(r.usage);

          let costCell = "N/A";
          if (typeof r.actualCostUsd === "number") {
            costCell = `${formatBudgetUsd(r.actualCostUsd, { perRequest: true })} (actual)`;
            totalMinCost += r.actualCostUsd;
            totalMaxCost += r.actualCostUsd;
            costCoveredCount += 1;
          } else if (typeof r.estimatedCostUsd === "number") {
            if (r.costBasis === "actual-channel") {
              costCell = `${formatBudgetUsd(r.estimatedCostUsd, { perRequest: true })} (channel est.)`;
              totalMinCost += r.estimatedCostUsd;
              totalMaxCost += r.estimatedCostUsd;
            } else if (
              r.costBasis === "channel-range" &&
              typeof r.estimatedCostMaxUsd === "number"
            ) {
              costCell = `${formatBudgetUsd(r.estimatedCostUsd, { perRequest: true })}–${formatBudgetUsd(r.estimatedCostMaxUsd, { perRequest: true })} (channel range)`;
              totalMinCost += r.estimatedCostUsd;
              totalMaxCost += r.estimatedCostMaxUsd;
              hasRangeCost = true;
            } else {
              costCell = `${formatBudgetUsd(r.estimatedCostUsd, { perRequest: true })} (est.)`;
              totalMinCost += r.estimatedCostUsd;
              totalMaxCost += r.estimatedCostUsd;
            }
            costCoveredCount += 1;
          }

          const ch = formatChannelLabel(r);
          const routing = formatRoutingLabel(r);
          const channelCell = ch
            ? routing && routing !== "Automatic"
              ? `${ch} [${routing.startsWith("Skipped") ? "skipped unavailable" : "failover"}]`
              : ch
            : "-";

          lines.push(
            hasAnyChannel
              ? `| \`${r.resolvedModel}\` | OK | ${channelCell} | ${r.latencyMs}ms | ${tokenStr} | ${costCell} |`
              : `| \`${r.resolvedModel}\` | OK | ${r.latencyMs}ms | ${tokenStr} | ${costCell} |`,
          );

          const headingExtra = ch ? ` — ${ch}` : "";
          answerBlocks.push(
            `## ${r.resolvedModel}${headingExtra}`,
            "",
            formatAnswerBody(r),
            "",
          );
        } else {
          const rawReason =
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason);
          const safeReason = client.sanitizeText(rawReason, 240);
          lines.push(
            hasAnyChannel
              ? `| \`${requested}\` | Error | - | - | - | - |`
              : `| \`${requested}\` | Error | - | - | - |`,
          );
          answerBlocks.push(`## ${requested} (Error)`, "", safeReason, "");
        }
      });

      if (costCoveredCount > 0) {
        const totalStr = hasRangeCost
          ? `${formatBudgetUsd(totalMinCost, { perRequest: true })}–${formatBudgetUsd(totalMaxCost, { perRequest: true })} (lowest–highest channel estimate)`
          : `${formatBudgetUsd(totalMinCost, { perRequest: true })}`;
        const costLabel =
          costCoveredCount < successCount
            ? `Known Cost: ${totalStr} (cost coverage: ${costCoveredCount}/${successCount} succeeded models)`
            : `Combined Est. Cost: ${totalStr} (${costCoveredCount}/${successCount} succeeded models)`;
        lines.push("", `**Succeeded**: ${successCount}/${models.length} | **${costLabel}**`);
      } else {
        lines.push("", `**Succeeded**: ${successCount}/${models.length}`);
      }

      lines.push("", ...answerBlocks);

      return {
        isError: successCount === 0,
        content: [
          {
            type: "text",
            text: client.redactOutputSecrets(lines.join("\n").trimEnd()),
          },
        ],
      };
    },
  );

  // Resource: live Kitool models catalog JSON
  server.registerResource(
    "kitool-models-catalog",
    "kitool://models",
    {
      title: "Kitool Live Model Catalog (JSON)",
      description:
        "Live public JSON snapshot from https://kitool.ai/api/v1/models containing active models, protocol endpoints, capabilities, and USD pricing.",
      mimeType: "application/json",
    },
    async (uri, ctx) => {
      const catalog = await client.getModelsCatalog({
        signal: ctx.mcpReq.signal,
      });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(catalog, null, 2),
          },
        ],
      };
    },
  );

  // Prompt 1: second-opinion
  server.registerPrompt(
    "second-opinion",
    {
      title: "Get a Second Opinion from Another LLM",
      description:
        "Ask alternative models via Kitool to critique a design decision, debug an issue, or review code.",
      argsSchema: {
        topic: z
          .string()
          .describe("The question, architecture choice, error, or code snippet to review."),
        models: z
          .string()
          .optional()
          .describe(
            "Optional comma-separated Kitool model IDs (leave blank to auto-pick from your authorized models).",
          ),
      },
    },
    ({ topic, models }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: models
              ? `Use the Kitool MCP tools (compare_answers or ask_model) to get an independent second opinion from [${models}] on the following topic, then synthesize agreements, disagreements, and concrete next steps:\n\n${topic}`
              : `First call list_available_models(type="chat") (or list_models(type="chat", capability="reasoning") if no key is configured) to pick 2–3 strong frontier models from different providers available on your Kitool key, then call compare_answers to get an independent second opinion on the following topic and synthesize key differences:\n\n${topic}`,
          },
        },
      ],
    }),
  );

  // Prompt 2: pick-best-model
  server.registerPrompt(
    "pick-best-model",
    {
      title: "Pick the Best Kitool Model for a Workload",
      description:
        "Analyze live Kitool pricing ranges, channel groups, context windows, and capabilities to recommend the best model for a workload.",
      argsSchema: {
        use_case: z
          .string()
          .describe("Describe your workload (e.g. 'high-volume code review with 50k input tokens')."),
        budget_priority: z
          .enum(["lowest-cost", "balanced", "max-quality"])
          .optional()
          .describe("Optimization priority (lowest-cost, balanced, or max-quality)."),
      },
    },
    ({ use_case, budget_priority }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Use Kitool's list_models (and list_available_models if an API key is configured) together with compare_models to evaluate live pricing ranges across channel groups, context lengths, and capabilities for this workload: "${use_case}" (priority: ${budget_priority ?? "balanced"}). Recommend 1 primary model and 1 fallback with an estimated monthly USD cost breakdown.`,
          },
        },
      ],
    }),
  );

  return { server, client, config: client.config };
}
