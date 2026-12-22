import { sanitizeUrlForLog } from "./config.js";
import {
  AvailableModelsResponse,
  KitoolGroup,
  KitoolModel,
  KitoolPricing,
} from "./types.js";

/**
 * Formats per-1M-token / per-image / per-second unit prices without aggressively
 * truncating >$1 rates to 2 decimals or rounding tiny non-zero values down to $0.
 */
export function formatUnitPriceUsd(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "N/A";
  }
  if (value === 0) {
    return "$0";
  }
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 0.0001) {
    return `${sign}$${abs.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
  }
  if (abs < 100) {
    return `${sign}$${Number(abs.toFixed(4))}`;
  }
  return `${sign}$${Number(abs.toFixed(2))}`;
}

/**
 * Formats estimated request or monthly spend amounts.
 * Tiny positive values (<$0.0001) render as "<$0.0001" rather than misleading "$0".
 */
export function formatBudgetUsd(
  value: number | undefined,
  options?: { signed?: boolean; perRequest?: boolean },
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "N/A";
  }
  if (value === 0) {
    return "$0.00";
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : options?.signed ? "+" : "";

  if (options?.perRequest) {
    if (abs < 0.000001) {
      return `${sign}<$0.000001`;
    }
    if (abs < 0.01) {
      return `${sign}$${abs.toFixed(6)}`;
    }
    return `${sign}$${abs.toFixed(4)}`;
  }

  if (abs < 0.0001) {
    return `${sign}<$0.0001`;
  }
  if (abs < 0.01) {
    return `${sign}$${abs.toFixed(4)}`;
  }
  return `${sign}$${abs.toFixed(2)}`;
}

/**
 * Backward-compatible helper retained for external library consumers.
 */
export function formatUsd(value: number | undefined, decimals = 4): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "N/A";
  }
  if (value === 0) {
    return "$0";
  }
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs < 0.0001) {
    return `${sign}$${abs.toFixed(6)}`;
  }
  if (abs < 1) {
    return `${sign}$${Number(abs.toFixed(decimals))}`;
  }
  return `${sign}$${Number(abs.toFixed(Math.max(2, Math.min(decimals, 4))))}`;
}

export function formatTokens(tokens: number | undefined): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens)) {
    return "N/A";
  }
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number(m.toFixed(2))}M`;
  }
  if (tokens >= 1_000) {
    const k = tokens / 1_000;
    return `${Number(k.toFixed(1))}K`;
  }
  return String(tokens);
}

export interface TokenRatePoint {
  groupId?: number;
  groupName?: string;
  input: number;
  output: number;
  cacheRead?: number;
}

export interface ModelTokenPriceRange {
  minInput: number;
  maxInput: number;
  minOutput: number;
  maxOutput: number;
  points: TokenRatePoint[];
  hasMultipleTiers: boolean;
  tierCount: number;
}

export function collectTokenRatePoints(model: KitoolModel): TokenRatePoint[] {
  const points: TokenRatePoint[] = [];

  if (model.groups?.length) {
    for (const g of model.groups) {
      if (
        typeof g.pricing?.input === "number" &&
        typeof g.pricing?.output === "number"
      ) {
        points.push({
          groupId: g.id,
          groupName: g.name,
          input: g.pricing.input,
          output: g.pricing.output,
          cacheRead: g.pricing.cache_read,
        });
      }
    }
  }

  if (
    points.length === 0 &&
    typeof model.pricing?.input === "number" &&
    typeof model.pricing?.output === "number"
  ) {
    points.push({
      input: model.pricing.input,
      output: model.pricing.output,
      cacheRead: model.pricing.cache_read,
    });
  }

  return points;
}

export function getModelTokenPriceRange(
  model: KitoolModel,
): ModelTokenPriceRange | undefined {
  if (model.pricing?.billing_mode && model.pricing.billing_mode !== "token") {
    return undefined;
  }

  const points = collectTokenRatePoints(model);
  if (points.length === 0) {
    return undefined;
  }

  const inputs = points.map((p) => p.input);
  const outputs = points.map((p) => p.output);
  const minInput = Math.min(...inputs);
  const maxInput = Math.max(...inputs);
  const minOutput = Math.min(...outputs);
  const maxOutput = Math.max(...outputs);

  const hasMultipleTiers =
    Math.abs(maxInput - minInput) > 1e-9 || Math.abs(maxOutput - minOutput) > 1e-9;

  return {
    minInput,
    maxInput,
    minOutput,
    maxOutput,
    points,
    hasMultipleTiers,
    tierCount: points.length,
  };
}

export function resolveChannelGroup(
  model: KitoolModel,
  groupQuery?: string,
): { matched?: KitoolGroup; error?: string } {
  if (!groupQuery?.trim()) {
    return {};
  }
  const groups = model.groups ?? [];
  if (groups.length === 0) {
    return {
      error: `Model "${model.id}" does not publish per-group channel rates.`,
    };
  }

  const q = groupQuery.trim().toLowerCase();
  const exactId = groups.find((g) => String(g.id) === q);
  if (exactId) {
    return { matched: exactId };
  }
  const exactName = groups.find((g) => g.name.toLowerCase() === q);
  if (exactName) {
    return { matched: exactName };
  }
  const partial = groups.filter((g) => g.name.toLowerCase().includes(q));
  if (partial.length === 1) {
    return { matched: partial[0] };
  }
  if (partial.length > 1) {
    return {
      error: `Ambiguous group "${groupQuery}" for "${model.id}". Matching groups: ${partial.map((g) => `${g.name} (#${g.id})`).join(", ")}.`,
    };
  }

  return {
    error: `Group "${groupQuery}" not found for "${model.id}". Available groups: ${groups.map((g) => `${g.name} (#${g.id})`).join(", ")}.`,
  };
}

function formatPctRange(values: number[]): string {
  const minPct = Math.min(...values);
  const maxPct = Math.max(...values);
  if (Math.abs(maxPct - minPct) <= 0.1) {
    return formatSignedSavingsPercent(maxPct);
  }
  return `${formatSignedSavingsPercent(minPct)} to ${formatSignedSavingsPercent(maxPct)}`;
}

function computeScopedSavingsNote(
  pricing: KitoolPricing,
  groupRates: KitoolGroup[],
): string {
  const officialIn = pricing.official_input;
  const officialOut = pricing.official_output;
  const hasOfficialIn = typeof officialIn === "number" && officialIn > 0;
  const hasOfficialOut = typeof officialOut === "number" && officialOut > 0;

  if (groupRates.length > 0 && hasOfficialIn && hasOfficialOut) {
    // Compute input and output discounts strictly against the supplied channel group(s).
    // Never average divergent input/output discounts into a misleading single number.
    const inPcts = groupRates.map(
      (g) => ((officialIn - g.pricing!.input!) / officialIn) * 100,
    );
    const outPcts = groupRates.map(
      (g) => ((officialOut - g.pricing!.output!) / officialOut) * 100,
    );
    const anyDivergent = inPcts.some(
      (inPct, i) => Math.abs(inPct - outPcts[i]!) > 0.5,
    );

    if (!anyDivergent) {
      return ` (${formatPctRange(inPcts)})`;
    }
    return ` (in: ${formatPctRange(inPcts)} / out: ${formatPctRange(outPcts)})`;
  }

  if (groupRates.length > 0 && hasOfficialIn) {
    const inPcts = groupRates.map(
      (g) => ((officialIn - g.pricing!.input!) / officialIn) * 100,
    );
    return ` (in: ${formatPctRange(inPcts)})`;
  }

  if (groupRates.length === 0 && typeof pricing.savings_percent === "number") {
    return ` (${formatSignedSavingsPercent(pricing.savings_percent)})`;
  }

  return "";
}

export function formatPricingSummary(
  pricing?: KitoolPricing,
  groups?: KitoolGroup[],
): string {
  if (!pricing) {
    return "N/A";
  }

  if (pricing.billing_mode === "token") {
    const groupRates = (groups ?? []).filter(
      (g) =>
        typeof g.pricing?.input === "number" &&
        typeof g.pricing?.output === "number",
    );

    let inputStr = formatUnitPriceUsd(pricing.input);
    let outputStr = formatUnitPriceUsd(pricing.output);

    if (groupRates.length > 1) {
      const minIn = Math.min(...groupRates.map((g) => g.pricing!.input!));
      const maxIn = Math.max(...groupRates.map((g) => g.pricing!.input!));
      const minOut = Math.min(...groupRates.map((g) => g.pricing!.output!));
      const maxOut = Math.max(...groupRates.map((g) => g.pricing!.output!));
      if (Math.abs(maxIn - minIn) > 1e-9 || Math.abs(maxOut - minOut) > 1e-9) {
        inputStr = `${formatUnitPriceUsd(minIn)}–${formatUnitPriceUsd(maxIn)}`;
        outputStr = `${formatUnitPriceUsd(minOut)}–${formatUnitPriceUsd(maxOut)}`;
      } else {
        inputStr = formatUnitPriceUsd(minIn);
        outputStr = formatUnitPriceUsd(minOut);
      }
    } else if (groupRates.length === 1) {
      inputStr = formatUnitPriceUsd(groupRates[0]!.pricing!.input);
      outputStr = formatUnitPriceUsd(groupRates[0]!.pricing!.output);
    }

    const savings = computeScopedSavingsNote(pricing, groupRates);
    const timeNote = pricing.time_pricing?.enabled
      ? ` [dynamic ${pricing.time_pricing.current_multiplier ?? 1}x now]`
      : "";
    return `${inputStr} in / ${outputStr} out per 1M${savings}${timeNote}`;
  }

  if (pricing.billing_mode === "image") {
    if (
      typeof pricing.min_price === "number" &&
      typeof pricing.max_price === "number" &&
      pricing.min_price !== pricing.max_price
    ) {
      return `${formatUnitPriceUsd(pricing.min_price)}–${formatUnitPriceUsd(pricing.max_price)} / image`;
    }
    return `${formatUnitPriceUsd(pricing.min_price ?? pricing.max_price)} / image`;
  }

  if (pricing.billing_mode === "video") {
    if (
      typeof pricing.min_price === "number" &&
      typeof pricing.max_price === "number" &&
      pricing.min_price !== pricing.max_price
    ) {
      return `${formatUnitPriceUsd(pricing.min_price)}–${formatUnitPriceUsd(pricing.max_price)} / sec`;
    }
    return `${formatUnitPriceUsd(pricing.min_price ?? pricing.max_price)} / sec`;
  }

  return "Custom";
}

export interface TokenCostEstimate {
  /** Lowest-channel (or selected-group) Kitool cost in USD. */
  kitoolCostUsd?: number;
  /** Highest-channel Kitool cost in USD when multiple groups produce different costs. */
  kitoolMaxCostUsd?: number;
  officialCostUsd?: number;
  /** Signed savings vs official for `kitoolCostUsd` (negative means Kitool channel is more expensive). */
  savingsUsd?: number;
  /** Signed savings percentage vs official for `kitoolCostUsd` (negative means extra cost vs official). */
  savingsPercent?: number;
  /** Signed savings percentage for `kitoolMaxCostUsd` when multiple groups produce different costs. */
  minSavingsPercent?: number;
  selectedGroup?: string;
  hasMultipleTiers: boolean;
  basis: "selected-group" | "channel-range" | "single-channel" | "unavailable";
}

function computeCostForRate(
  rate: { input: number; output: number; cacheRead?: number },
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number },
): number {
  const cached = Math.max(
    0,
    Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens),
  );
  const uncachedInput = Math.max(0, usage.inputTokens - cached);
  const cacheRate = rate.cacheRead ?? rate.input;
  return (
    (uncachedInput * rate.input +
      cached * cacheRate +
      usage.outputTokens * rate.output) /
    1_000_000
  );
}

/**
 * Estimates USD token cost for a Kitool model.
 * Evaluates actual token cost for every channel group individually before taking min/max,
 * so cross-over input/output pricing across channels always produces an exact [min, max] interval.
 *
 * Note: For dynamic time-of-day models (e.g. DeepSeek), Kitool's top-level
 * pricing.input/output and groups[].pricing ALREADY include the active multiplier;
 * this function intentionally does NOT multiply by current_multiplier again.
 */
export function calculateTokenCost(
  model: KitoolModel,
  usage: {
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens?: number;
  },
  options?: { group?: KitoolGroup },
): TokenCostEstimate {
  const pricing = model.pricing;
  if (!pricing || pricing.billing_mode !== "token") {
    return { hasMultipleTiers: false, basis: "unavailable" };
  }

  let officialCostUsd: number | undefined;
  if (
    typeof pricing.official_input === "number" &&
    typeof pricing.official_output === "number"
  ) {
    officialCostUsd = computeCostForRate(
      {
        input: pricing.official_input,
        output: pricing.official_output,
        cacheRead: pricing.official_cache_read,
      },
      usage,
    );
  }

  // Case 1: Caller selected (or X-Kitool-Group-ID identified) an explicit channel group
  if (options?.group) {
    const gp = options.group.pricing;
    if (typeof gp?.input === "number" && typeof gp?.output === "number") {
      const kitoolCostUsd = computeCostForRate(
        { input: gp.input, output: gp.output, cacheRead: gp.cache_read },
        usage,
      );
      const savingsUsd =
        typeof officialCostUsd === "number"
          ? officialCostUsd - kitoolCostUsd
          : undefined;
      const savingsPercent =
        typeof savingsUsd === "number" &&
        typeof officialCostUsd === "number" &&
        officialCostUsd > 0
          ? (savingsUsd / officialCostUsd) * 100
          : undefined;

      return {
        kitoolCostUsd,
        officialCostUsd,
        savingsUsd,
        savingsPercent,
        selectedGroup: `${options.group.name} (#${options.group.id})`,
        hasMultipleTiers: false,
        basis: "selected-group",
      };
    }
  }

  // Case 2: Evaluate actual token spend across every candidate channel group, then take true min..max
  const points = collectTokenRatePoints(model);
  if (points.length === 0) {
    return { officialCostUsd, hasMultipleTiers: false, basis: "unavailable" };
  }

  const perChannelCosts = points.map((pt) => computeCostForRate(pt, usage));
  const kitoolCostUsd = Math.min(...perChannelCosts);
  const rawMaxCostUsd = Math.max(...perChannelCosts);
  const hasCostSpread = Math.abs(rawMaxCostUsd - kitoolCostUsd) > 1e-12;
  const kitoolMaxCostUsd = hasCostSpread ? rawMaxCostUsd : undefined;

  const savingsUsd =
    typeof officialCostUsd === "number"
      ? officialCostUsd - kitoolCostUsd
      : undefined;
  const savingsPercent =
    typeof savingsUsd === "number" &&
    typeof officialCostUsd === "number" &&
    officialCostUsd > 0
      ? (savingsUsd / officialCostUsd) * 100
      : undefined;

  const minSavingsPercent =
    typeof kitoolMaxCostUsd === "number" &&
    typeof officialCostUsd === "number" &&
    officialCostUsd > 0
      ? ((officialCostUsd - kitoolMaxCostUsd) / officialCostUsd) * 100
      : undefined;

  return {
    kitoolCostUsd,
    kitoolMaxCostUsd,
    officialCostUsd,
    savingsUsd,
    savingsPercent,
    minSavingsPercent,
    hasMultipleTiers: hasCostSpread,
    basis: hasCostSpread ? "channel-range" : "single-channel",
  };
}

export function formatSignedSavingsPercent(percent: number | undefined): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) {
    return "-";
  }
  const rounded = Number(percent.toFixed(1));
  if (rounded >= 0) {
    return `${rounded}% saved`;
  }
  return `+${Math.abs(rounded)}% vs official`;
}

export function formatModelListMarkdown(
  models: KitoolModel[],
  meta: {
    totalCatalog: number;
    matchedCount: number;
    limit: number;
    updatedAt?: string;
    baseUrl: string;
  },
): string {
  const safeOrigin = sanitizeUrlForLog(meta.baseUrl);
  const lines: string[] = [
    `# Kitool AI Models (${models.length} shown of ${meta.matchedCount} matched / ${meta.totalCatalog} total; limit=${meta.limit})`,
  ];

  if (meta.updatedAt) {
    lines.push(
      `Catalog updated: ${meta.updatedAt} | Source: ${safeOrigin}/api/v1/models`,
    );
  }

  if (models.length === 0) {
    lines.push(
      "",
      "No models matched your filters. Try relaxing `provider`, `type`, `capability`, or `query`, or set `include_deprecated: true`.",
    );
    return lines.join("\n");
  }

  lines.push(
    "",
    "| Model ID | Provider | Type | Context | Pricing (USD, min–max across groups) | Capabilities |",
    "| --- | --- | --- | --- | --- | --- |",
  );

  for (const m of models) {
    const caps: string[] = [];
    if (m.capabilities?.reasoning) caps.push("reasoning");
    if (m.capabilities?.tool_call) caps.push("tools");
    if (m.capabilities?.structured_output) caps.push("json");
    if (m.metadata?.open_weights) caps.push("open-weights");
    if (m.metadata?.status === "deprecated") caps.push("deprecated");

    lines.push(
      `| \`${m.id}\` | ${m.provider} | ${m.type} | ${formatTokens(m.context_length)} | ${formatPricingSummary(m.pricing, m.groups)} | ${caps.join(", ") || "-"} |`,
    );
  }

  lines.push(
    "",
    `Note: Multi-group models show lowest–highest channel rates; actual billing depends on your API key's channel group. Use \`list_available_models\` to see models authorized for your key, or visit ${safeOrigin}/model-plaza.`,
  );

  return lines.join("\n");
}

export function formatAvailableModelsMarkdown(
  available: AvailableModelsResponse,
  catalogById: Map<string, KitoolModel>,
  meta: {
    shown: AvailableModelsResponse["data"];
    matchedCount: number;
    limit: number;
    baseUrl: string;
    catalogAvailable: boolean;
    skippedTypeFilter?: string;
    providerKeyOverrides?: string[];
  },
): string {
  const safeOrigin = sanitizeUrlForLog(meta.baseUrl);
  const keyTypeLabel = available.isAggregateKey
    ? "Aggregate Key (multi-group automatic priority & failover)"
    : "Single-Group Key";

  const lines: string[] = [
    `# Authorized Models for Your Kitool API Key (${meta.shown.length} shown of ${meta.matchedCount} matched / ${available.data.length} authorized; limit=${meta.limit})`,
    `Key Source: \`${available.keySource}\` | Mode: ${keyTypeLabel} | Endpoint: ${safeOrigin}/v1/models`,
  ];

  if (available.aggregate_incomplete) {
    const missingIds = available.aggregate_incomplete_group_ids.length
      ? available.aggregate_incomplete_group_ids.map((id) => `#${id}`).join(", ")
      : "unknown";
    lines.push(
      "",
      `> **Warning (Incomplete Aggregate Catalog)**: One or more channel groups temporarily failed to respond during discovery (incomplete group IDs: ${missingIds}). Some authorized models may be temporarily omitted from this list.`,
    );
  }

  if (!meta.catalogAvailable) {
    const filterNote = meta.skippedTypeFilter
      ? ` Model \`type="${meta.skippedTypeFilter}"\` filtering could not be verified and was skipped so authorized models are not hidden.`
      : "";
    lines.push(
      "",
      `> **Note (Public Catalog Metadata Unavailable)**: Could not fetch \`/api/v1/models\` to enrich types and USD pricing.${filterNote} Showing authorized models returned directly by \`/v1/models\`.`,
    );
  }

  if (
    available.keySource === "KITOOL_API_KEY" &&
    meta.providerKeyOverrides &&
    meta.providerKeyOverrides.length > 0
  ) {
    lines.push(
      "",
      `> **Key Precedence Notice**: Provider-specific overrides are also configured (${meta.providerKeyOverrides.join(", ")}). Chat calls (\`ask_model\` / \`compare_answers\`) for those providers will use the provider-specific key instead of \`KITOOL_API_KEY\`.`,
    );
  }

  if (meta.shown.length === 0) {
    lines.push(
      "",
      "No authorized models matched your filters. Try clearing `provider`, `type`, or `query`, or check your key's assigned channel groups at https://kitool.ai/keys.",
    );
    return lines.join("\n");
  }

  lines.push(
    "",
    "| Model ID | Provider | Type | Authorized Channels (priority order) | Pricing (USD) |",
    "| --- | --- | --- | --- | --- |",
  );

  for (const entry of meta.shown) {
    const catalogModel = catalogById.get(entry.id.toLowerCase());
    const provider = catalogModel?.provider ?? entry.owned_by ?? "-";
    const type = catalogModel?.type ?? (meta.catalogAvailable ? "-" : "unknown");

    const channelText = entry.aggregate_groups?.length
      ? entry.aggregate_groups
          .map((g) =>
            typeof g.rate_multiplier === "number"
              ? `${g.name} (#${g.id}, ${g.rate_multiplier}x)`
              : `${g.name} (#${g.id})`,
          )
          .join(" → ")
      : "Single assigned group";

    let pricingText = meta.catalogAvailable
      ? "Channel pricing unavailable"
      : "Catalog metadata unavailable";

    if (catalogModel?.pricing) {
      if (entry.aggregate_groups?.length) {
        if (catalogModel.pricing.billing_mode === "token") {
          const authIds = new Set(entry.aggregate_groups.map((g) => g.id));
          const pricedAuthorizedGroups = (catalogModel.groups ?? []).filter(
            (g) =>
              authIds.has(g.id) &&
              typeof g.pricing?.input === "number" &&
              Number.isFinite(g.pricing.input) &&
              typeof g.pricing?.output === "number" &&
              Number.isFinite(g.pricing.output),
          );

          if (pricedAuthorizedGroups.length > 0) {
            const summary = formatPricingSummary(
              catalogModel.pricing,
              pricedAuthorizedGroups,
            );
            pricingText =
              pricedAuthorizedGroups.length < entry.aggregate_groups.length
                ? `${summary} (${pricedAuthorizedGroups.length}/${entry.aggregate_groups.length} groups priced)`
                : summary;
          } else {
            const platformRef = formatPricingSummary(
              catalogModel.pricing,
              catalogModel.groups,
            );
            pricingText = `Channel pricing unavailable (platform ref: ${platformRef})`;
          }
        } else {
          // Image/video models publish tier pricing on pricing.tiers rather than per-group token pricing
          pricingText = formatPricingSummary(
            catalogModel.pricing,
            catalogModel.groups,
          );
        }
      } else {
        const range = getModelTokenPriceRange(catalogModel);
        const summary = formatPricingSummary(
          catalogModel.pricing,
          catalogModel.groups,
        );
        if (range?.hasMultipleTiers) {
          pricingText = `Platform ref (assigned group unknown): ${summary}`;
        } else {
          pricingText = summary;
        }
      }
    }

    lines.push(
      `| \`${entry.id}\` | ${provider} | ${type} | ${channelText} | ${pricingText} |`,
    );
  }

  lines.push(
    "",
    "Tip: Calls via `ask_model` and `compare_answers` automatically follow your key's channel priority and failover rules, and report the actual channel used from `X-Kitool-Group-ID`.",
  );

  return lines.join("\n");
}

export function formatModelDetailMarkdown(
  model: KitoolModel,
  baseUrl: string,
): string {
  const lines: string[] = [
    `# ${model.name} (\`${model.id}\`)`,
    "",
    `- **Provider**: ${model.provider}${model.owned_by ? ` (${model.owned_by})` : ""}`,
    `- **Type**: ${model.type}${model.metadata?.status ? ` (${model.metadata.status})` : ""}`,
  ];

  if (model.canonical_id) {
    lines.push(`- **Canonical ID**: \`${model.canonical_id}\``);
  }
  if (model.context_length || model.max_input_tokens || model.max_output_tokens) {
    lines.push(
      `- **Limits**: Context ${formatTokens(model.context_length)}, Max Input ${formatTokens(model.max_input_tokens)}, Max Output ${formatTokens(model.max_output_tokens)}`,
    );
  }
  if (model.architecture) {
    lines.push(
      `- **Modalities**: Input [${(model.architecture.input_modalities ?? []).join(", ") || "N/A"}] -> Output [${(model.architecture.output_modalities ?? []).join(", ") || "N/A"}]`,
    );
  }
  if (model.capabilities) {
    const efforts = model.capabilities.reasoning_efforts?.length
      ? ` (${model.capabilities.reasoning_efforts.join(", ")})`
      : "";
    lines.push(
      `- **Capabilities**: reasoning=${Boolean(model.capabilities.reasoning)}${efforts}, tool_call=${Boolean(model.capabilities.tool_call)}, structured_output=${Boolean(model.capabilities.structured_output)}`,
    );
  }
  if (model.metadata) {
    const metaParts: string[] = [];
    if (model.metadata.family) metaParts.push(`family=${model.metadata.family}`);
    if (model.metadata.release_date) metaParts.push(`released=${model.metadata.release_date}`);
    if (model.metadata.knowledge) metaParts.push(`knowledge=${model.metadata.knowledge}`);
    if (typeof model.metadata.open_weights === "boolean") {
      metaParts.push(`open_weights=${model.metadata.open_weights}`);
    }
    if (metaParts.length > 0) {
      lines.push(`- **Metadata**: ${metaParts.join(", ")}`);
    }
  }

  const safeOrigin = sanitizeUrlForLog(baseUrl);
  if (model.endpoints?.length) {
    lines.push("", "## Supported Endpoints");
    for (const ep of model.endpoints) {
      lines.push(`- **${ep.protocol}**: \`${safeOrigin}${ep.path}\``);
    }
  }

  if (model.pricing) {
    lines.push("", "## Pricing (USD)");
    const p = model.pricing;
    if (p.billing_mode === "token") {
      const range = getModelTokenPriceRange(model);
      if (range?.hasMultipleTiers) {
        lines.push(
          `- **Kitool Rate Range (per 1M tokens across ${range.tierCount} groups)**: Input ${formatUnitPriceUsd(range.minInput)}–${formatUnitPriceUsd(range.maxInput)} | Output ${formatUnitPriceUsd(range.minOutput)}–${formatUnitPriceUsd(range.maxOutput)}`,
        );
        lines.push(
          `- **Lowest Channel Rate (per 1M tokens)**: Input ${formatUnitPriceUsd(p.input)} | Output ${formatUnitPriceUsd(p.output)} | Cache Read ${formatUnitPriceUsd(p.cache_read)}${typeof p.cache_write === "number" ? ` | Cache Write ${formatUnitPriceUsd(p.cache_write)}` : ""}`,
        );
      } else {
        lines.push(
          `- **Kitool Rate (per 1M tokens)**: Input ${formatUnitPriceUsd(p.input)} | Output ${formatUnitPriceUsd(p.output)} | Cache Read ${formatUnitPriceUsd(p.cache_read)}${typeof p.cache_write === "number" ? ` | Cache Write ${formatUnitPriceUsd(p.cache_write)}` : ""}`,
        );
      }

      if (typeof p.official_input === "number" || typeof p.official_output === "number") {
        lines.push(
          `- **Official Rate (per 1M tokens)**: Input ${formatUnitPriceUsd(p.official_input)} | Output ${formatUnitPriceUsd(p.official_output)}${typeof p.savings_percent === "number" ? ` (**up to ${p.savings_percent}% savings** on lowest group)` : ""}`,
        );
      }

      if (p.time_pricing?.enabled) {
        const tp = p.time_pricing;
        lines.push(
          `- **Dynamic Time-of-Day Pricing** (${tp.timezone ?? "UTC"}): Current multiplier **${tp.current_multiplier ?? 1}x** (already reflected in top-level rate above; 1x base rate: ${formatUnitPriceUsd(tp.base_input)} in / ${formatUnitPriceUsd(tp.base_output)} out)`,
        );
        if (tp.rates?.length) {
          for (const rate of tp.rates) {
            const windowsText = rate.windows
              .map((w) => {
                const utcPart =
                  w.utc_start_time && w.utc_end_time
                    ? ` (UTC ${w.utc_start_time}–${w.utc_end_time})`
                    : "";
                return `${w.start_time}–${w.end_time}${utcPart}`;
              })
              .join(", ");
            lines.push(
              `  - **${rate.multiplier}x** [${windowsText}]: ${formatUnitPriceUsd(rate.input)} in / ${formatUnitPriceUsd(rate.output)} out${typeof rate.cache_read === "number" ? ` / ${formatUnitPriceUsd(rate.cache_read)} cache read` : ""} per 1M`,
            );
          }
        }
      }
    } else if (p.tiers?.length) {
      for (const tier of p.tiers) {
        const tierLabel = tier.label ?? tier.resolution ?? "default";
        lines.push(
          `- **${tierLabel}**: ${formatUnitPriceUsd(tier.price)} (${tier.unit ?? p.unit ?? "unit"})`,
        );
      }
    } else {
      lines.push(`- ${formatPricingSummary(p, model.groups)}`);
    }
  }

  if (model.groups?.length) {
    lines.push("", "## Available Channel Groups");
    for (const g of model.groups) {
      const ratePart =
        typeof g.rate_multiplier === "number" ? ` (${g.rate_multiplier}x multiplier)` : "";
      let pricePart = "";
      if (
        g.pricing &&
        typeof g.pricing.input === "number" &&
        typeof g.pricing.output === "number"
      ) {
        let savingsPart = "";
        if (
          typeof model.pricing?.official_input === "number" &&
          model.pricing.official_input > 0
        ) {
          const groupSavingsPct =
            ((model.pricing.official_input - g.pricing.input) /
              model.pricing.official_input) *
            100;
          savingsPart = `, ${formatSignedSavingsPercent(groupSavingsPct)}`;
        }
        pricePart = ` — ${formatUnitPriceUsd(g.pricing.input)} in / ${formatUnitPriceUsd(g.pricing.output)} out per 1M${savingsPart}`;
      }
      lines.push(`- **${g.name}** (group #${g.id})${ratePart}${pricePart}`);
    }
  }

  lines.push("", `Live details: ${safeOrigin}/model-plaza | API Keys: ${safeOrigin}/keys`);
  return lines.join("\n");
}
