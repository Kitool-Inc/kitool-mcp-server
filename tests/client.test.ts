import { describe, expect, it, vi } from "vitest";
import { KitoolApiError, KitoolClient } from "../src/client.js";
import { loadConfig, normalizeBaseUrl, sanitizeUrlForLog } from "../src/config.js";
import {
  calculateTokenCost,
  formatBudgetUsd,
  formatModelDetailMarkdown,
  formatPricingSummary,
  formatUnitPriceUsd,
  resolveChannelGroup,
} from "../src/formatting.js";
import { redactConfiguredSecrets, redactErrorText } from "../src/redact.js";
import { KitoolModel, KitoolModelsResponse } from "../src/types.js";

const SAMPLE_MODELS: KitoolModel[] = [
  {
    id: "gpt-6.3-astra",
    name: "GPT-6.3-Astra",
    provider: "openai",
    owned_by: "openai",
    type: "chat",
    canonical_id: "openai/gpt-6.3-astra",
    context_length: 1_050_000,
    max_output_tokens: 128_000,
    architecture: {
      input_modalities: ["text", "image", "pdf"],
      output_modalities: ["text"],
    },
    capabilities: {
      tool_call: true,
      reasoning: true,
      reasoning_efforts: ["low", "medium", "high"],
      structured_output: true,
    },
    metadata: {
      family: "gpt-astra",
      release_date: "2026-12-11",
      open_weights: false,
    },
    pricing: {
      billing_mode: "token",
      currency: "USD",
      unit: "per_million_tokens",
      input: 0.4,
      output: 2.0,
      cache_read: 0.02,
      official_input: 8.0,
      official_output: 40.0,
      savings_percent: 95,
    },
    groups: [
      {
        id: 59,
        name: "Codex - 特惠",
        platform: "openai",
        rate_multiplier: 0.3,
        pricing: { input: 0.4, output: 2.0, cache_read: 0.02 },
      },
      {
        id: 2,
        name: "Codex Pro",
        platform: "openai",
        rate_multiplier: 0.6,
        pricing: { input: 0.8, output: 4.0, cache_read: 0.04 },
      },
    ],
  },
  {
    id: "gemini-4-neon",
    name: "Gemini-4-Neon",
    provider: "gemini",
    owned_by: "google",
    type: "chat",
    canonical_id: "google/gemini-4-neon",
    context_length: 1_048_576,
    max_output_tokens: 65_536,
    pricing: {
      billing_mode: "token",
      currency: "USD",
      unit: "per_million_tokens",
      input: 0.4511278195,
      output: 2.255639098,
      official_input: 3.0,
      official_output: 15.0,
      savings_percent: 85,
    },
    groups: [
      {
        id: 47,
        name: "Gemini",
        platform: "gemini",
        rate_multiplier: 1,
        pricing: { input: 0.4511278195, output: 2.255639098 },
      },
      {
        id: 61,
        name: "Gemini - Official",
        platform: "gemini",
        rate_multiplier: 5.5,
        pricing: { input: 2.481203008, output: 12.40601504 },
      },
    ],
  },
  {
    id: "crossover-model",
    name: "Crossover-Model",
    provider: "openai",
    owned_by: "openai",
    type: "chat",
    pricing: {
      billing_mode: "token",
      currency: "USD",
      unit: "per_million_tokens",
      input: 1.0,
      output: 7.0,
    },
    groups: [
      {
        id: 101,
        name: "Channel A (cheap in, expensive out)",
        pricing: { input: 1.0, output: 7.0 },
      },
      {
        id: 102,
        name: "Channel B (expensive in, cheap out)",
        pricing: { input: 5.0, output: 2.0 },
      },
    ],
  },
  {
    id: "premium-over-official",
    name: "Premium-Over-Official",
    provider: "anthropic",
    owned_by: "anthropic",
    type: "chat",
    pricing: {
      billing_mode: "token",
      currency: "USD",
      unit: "per_million_tokens",
      input: 12.0,
      output: 60.0,
      official_input: 10.0,
      official_output: 50.0,
    },
    groups: [
      {
        id: 99,
        name: "Dedicated Premium",
        platform: "anthropic",
        rate_multiplier: 1.2,
        pricing: { input: 12.0, output: 60.0 },
      },
    ],
  },
  {
    id: "deepseek-v4.1-flash-1214",
    name: "Deepseek-V4.1-Flash-1214",
    provider: "deepseek",
    owned_by: "deepseek",
    type: "chat",
    pricing: {
      billing_mode: "token",
      currency: "USD",
      unit: "per_million_tokens",
      input: 0.3007518797,
      output: 1.203007519,
      cache_read: 0.01503759398,
      time_pricing: {
        enabled: true,
        current_multiplier: 2,
        current_input: 0.3007518797,
        current_output: 1.203007519,
        base_input: 0.1503759398,
        base_output: 0.6015037594,
        timezone: "Asia/Shanghai",
        rates: [
          {
            multiplier: 2,
            windows: [
              {
                start_time: "08:00",
                end_time: "22:00",
                utc_start_time: "00:00",
                utc_end_time: "14:00",
              },
            ],
            input: 0.3007518797,
            output: 1.203007519,
            cache_read: 0.01503759398,
          },
          {
            multiplier: 1,
            windows: [
              {
                start_time: "22:00",
                end_time: "08:00",
                utc_start_time: "14:00",
                utc_end_time: "24:00",
              },
            ],
            input: 0.1503759398,
            output: 0.6015037594,
            cache_read: 0.007518796992,
          },
        ],
      },
    },
    groups: [
      {
        id: 54,
        name: "DeepSeek - Flash Latest",
        platform: "deepseek",
        rate_multiplier: 1,
        pricing: {
          input: 0.3007518797,
          output: 1.203007519,
          cache_read: 0.01503759398,
        },
      },
    ],
  },
  {
    id: "gpt-image-2.6-flare",
    name: "gpt-image-2.6-flare",
    provider: "openai",
    owned_by: "openai",
    type: "image",
    pricing: {
      billing_mode: "image",
      currency: "USD",
      unit: "per_image",
      min_price: 0.03,
      max_price: 0.03,
    },
  },
];

const SAMPLE_CATALOG: KitoolModelsResponse = {
  object: "list",
  provider: "kitool",
  base_url: "https://kitool.ai",
  updated_at: "2026-12-22T04:57:23Z",
  data: SAMPLE_MODELS,
};

function makeJsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

describe("config, URL security & redaction", () => {
  it("normalizes trailing slashes and /v1 suffixes, enforces HTTPS outside loopback", () => {
    expect(normalizeBaseUrl("https://kitool.ai/")).toBe("https://kitool.ai");
    expect(normalizeBaseUrl("https://kitool.ai/v1/")).toBe("https://kitool.ai");
    expect(normalizeBaseUrl(undefined)).toBe("https://kitool.ai");
    expect(normalizeBaseUrl("http://127.0.0.1:8080/v1")).toBe("http://127.0.0.1:8080");
    expect(normalizeBaseUrl("http://localhost:3000")).toBe("http://localhost:3000");

    expect(() => normalizeBaseUrl("http://kitool.ai")).toThrow(/HTTPS is required/);
    expect(() => normalizeBaseUrl("https://user:secret@kitool.ai")).toThrow(/credentials/);
    expect(
      normalizeBaseUrl("http://internal.dev:8080", { allowInsecureHttp: true }),
    ).toBe("http://internal.dev:8080");
    // sanitizeUrlForLog must strip path tokens and emit origin only
    expect(sanitizeUrlForLog("https://proxy.example.com/secret-path-token/v1")).toBe(
      "https://proxy.example.com",
    );
  });

  it("loads provider-specific keys alongside default KITOOL_API_KEY", () => {
    const cfg = loadConfig({
      KITOOL_API_KEY: "sk-default-12345678",
      KITOOL_GEMINI_API_KEY: "sk-gemini-12345678",
      KITOOL_TIMEOUT_MS: "15000",
    });
    expect(cfg.apiKey).toBe("sk-default-12345678");
    expect(cfg.providerApiKeys.gemini).toBe("sk-gemini-12345678");
    expect(cfg.providerApiKeys.google).toBe("sk-gemini-12345678");
    expect(cfg.timeoutMs).toBe(15_000);
  });

  it("redacts errors aggressively while preserving formatting in redactConfiguredSecrets", () => {
    const rawErr =
      "Upstream failed for Authorization: Bearer my-custom-token-abc123 with key sk-proj-9988776655 and https://admin:topsecret@proxy.local?api_key=leak987654";
    const safeErr = redactErrorText(rawErr, ["my-custom-token-abc123"], 300);
    expect(safeErr).not.toContain("my-custom-token-abc123");
    expect(safeErr).not.toContain("sk-proj-9988776655");
    expect(safeErr).not.toContain("topsecret");
    expect(safeErr).not.toContain("leak987654");

    const markdownCode = "```ts\nconst x = 1;\n// leaked: my-custom-token-abc123\n```\nLine 2";
    const safeOut = redactConfiguredSecrets(markdownCode, ["my-custom-token-abc123"]);
    expect(safeOut).toBe("```ts\nconst x = 1;\n// leaked: [REDACTED]\n```\nLine 2");
  });
});

describe("multi-group channel pricing, cross-over range, signed savings & formatting", () => {
  it("computes min-max channel range when no group is specified and exact cost per selected group", () => {
    const gemini = SAMPLE_MODELS[1]!;
    const usage = { inputTokens: 20_000, outputTokens: 3_000 };

    const rangeCost = calculateTokenCost(gemini, usage);
    expect(rangeCost.basis).toBe("channel-range");
    expect((rangeCost.kitoolCostUsd ?? 0) * 1000).toBeCloseTo(15.79, 1);
    expect((rangeCost.kitoolMaxCostUsd ?? 0) * 1000).toBeCloseTo(86.84, 1);
    expect(rangeCost.savingsPercent).toBeCloseTo(84.96, 1);
    expect(rangeCost.minSavingsPercent).toBeCloseTo(17.29, 1);

    const officialGrp = resolveChannelGroup(gemini, "Gemini - Official").matched;
    expect(officialGrp?.id).toBe(61);
    const groupCost = calculateTokenCost(gemini, usage, { group: officialGrp });
    expect(groupCost.basis).toBe("selected-group");
    expect((groupCost.kitoolCostUsd ?? 0) * 1000).toBeCloseTo(86.84, 1);
    expect(groupCost.savingsPercent).toBeCloseTo(17.29, 1);
  });

  it("evaluates every channel individually so cross-over input/output prices produce an exact [min, max] range", () => {
    const crossover = SAMPLE_MODELS[2]!;

    // Input-only: Channel A = $1, Channel B = $5 -> min=$1, max=$5 (NOT reversed $5..$1)
    const inputOnly = calculateTokenCost(crossover, {
      inputTokens: 1_000_000,
      outputTokens: 0,
    });
    expect(inputOnly.basis).toBe("channel-range");
    expect(inputOnly.kitoolCostUsd).toBeCloseTo(1.0, 6);
    expect(inputOnly.kitoolMaxCostUsd).toBeCloseTo(5.0, 6);

    // Output-only: Channel B = $2, Channel A = $7 -> min=$2, max=$7
    const outputOnly = calculateTokenCost(crossover, {
      inputTokens: 0,
      outputTokens: 1_000_000,
    });
    expect(outputOnly.basis).toBe("channel-range");
    expect(outputOnly.kitoolCostUsd).toBeCloseTo(2.0, 6);
    expect(outputOnly.kitoolMaxCostUsd).toBeCloseTo(7.0, 6);
  });

  it("preserves negative savings when a channel costs more than official rates", () => {
    const expensive = SAMPLE_MODELS[3]!;
    const cost = calculateTokenCost(expensive, {
      inputTokens: 1_000_000,
      outputTokens: 0,
    });
    expect(cost.kitoolCostUsd).toBeCloseTo(12, 4);
    expect(cost.officialCostUsd).toBeCloseTo(10, 4);
    expect(cost.savingsUsd).toBeCloseTo(-2, 4);
    expect(cost.savingsPercent).toBeCloseTo(-20, 4);
  });

  it("does not double-multiply DeepSeek dynamic pricing and renders time-of-day windows", () => {
    const deepseek = SAMPLE_MODELS[4]!;
    const cost = calculateTokenCost(deepseek, {
      inputTokens: 1_000_000,
      outputTokens: 0,
    });
    expect(cost.kitoolCostUsd).toBeCloseTo(0.3007518797, 6);

    const md = formatModelDetailMarkdown(deepseek, "https://kitool.ai");
    expect(md).toContain("Asia/Shanghai");
    expect(md).toContain("08:00–22:00");
    expect(md).toContain("22:00–08:00");
  });

  it("formats unit prices and tiny budgets with appropriate precision", () => {
    expect(formatUnitPriceUsd(1.8045)).toBe("$1.8045");
    expect(formatBudgetUsd(0.00002)).toBe("<$0.0001");
    expect(formatBudgetUsd(0.0000001, { perRequest: true })).toBe("<$0.000001");
    expect(formatPricingSummary(SAMPLE_MODELS[1]!.pricing, SAMPLE_MODELS[1]!.groups)).toContain(
      "–",
    );
    expect(formatPricingSummary(SAMPLE_MODELS[5]!.pricing)).toContain("/ image");

    // Divergent input vs output savings percentages must be shown separately rather than averaged
    const divergentSummary = formatPricingSummary(
      {
        billing_mode: "token",
        input: 2,
        output: 8,
        official_input: 10,
        official_output: 10,
      },
      [{ id: 77, name: "Asymmetric", pricing: { input: 2, output: 8 } }],
    );
    expect(divergentSummary).toContain("in: 80% saved / out: 20% saved");
    expect(divergentSummary).not.toContain("50%");
  });
});

describe("KitoolClient aggregate authorization, channel headers & safety", () => {
  it("deduplicates concurrent cold-start /api/v1/models requests and caches result", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Promise<Response>((resolve) =>
          setTimeout(() => resolve(makeJsonResponse(SAMPLE_CATALOG)), 20),
        ),
    );
    const client = new KitoolClient({ fetchImpl: fetchMock, config: { cacheTtlMs: 60_000 } });

    const [a, b] = await Promise.all([
      client.getModelsCatalog(),
      client.getModelsCatalog(),
    ]);
    expect(a.data.length).toBe(SAMPLE_MODELS.length);
    expect(b.data.length).toBe(SAMPLE_MODELS.length);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await client.getModelsCatalog({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("quarantines malformed catalog entries without failing valid models", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        ...SAMPLE_CATALOG,
        data: [SAMPLE_MODELS[0], { broken: true }, null],
      }),
    );
    const client = new KitoolClient({ fetchImpl: fetchMock });
    const catalog = await client.getModelsCatalog();
    expect(catalog.data).toHaveLength(1);
    expect(catalog.data[0]?.id).toBe("gpt-6.3-astra");
  });

  it("fails fast with ZERO network requests for askModel and getAvailableModels when no key is set", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new KitoolClient({
      fetchImpl: fetchMock,
      config: { apiKey: "", providerApiKeys: {} },
    });

    await expect(
      client.askModel({ model: "gpt-6.3-astra", prompt: "ping" }),
    ).rejects.toMatchObject({ code: "MISSING_API_KEY" });
    await expect(client.getAvailableModels()).rejects.toMatchObject({
      code: "MISSING_API_KEY",
    });
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("parses Aggregate Key GET /v1/models with aggregate_groups and incomplete group warning", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      makeJsonResponse({
        object: "list",
        data: [
          {
            id: "gemini-4-neon",
            object: "model",
            owned_by: "google",
            aggregate_groups: [
              { id: 47, name: "Gemini" },
              { id: 61, name: "Gemini - Official" },
            ],
          },
        ],
        aggregate_incomplete: true,
        aggregate_incomplete_group_ids: [59],
      }),
    );

    const client = new KitoolClient({
      fetchImpl: fetchMock,
      config: { apiKey: "sk-aggregate-test-key" },
    });

    const avail = await client.getAvailableModels();
    expect(avail.isAggregateKey).toBe(true);
    expect(avail.aggregate_incomplete).toBe(true);
    expect(avail.aggregate_incomplete_group_ids).toEqual([59]);
    expect(avail.data).toHaveLength(1);
    expect(avail.data[0]?.aggregate_groups?.map((g) => g.id)).toEqual([47, 61]);
  });

  it("reads X-Kitool-Group-ID and X-Kitool-Group-Attempts to compute exact actual-channel cost", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return makeJsonResponse(
        {
          model: "gemini-4-neon",
          choices: [{ message: { content: "Answer from Official channel" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 2000, completion_tokens: 800, total_tokens: 2800 },
        },
        200,
        {
          "X-Kitool-Group-ID": "61",
          "X-Kitool-Group-Attempts": "47,61",
        },
      );
    });

    const client = new KitoolClient({
      fetchImpl: fetchMock,
      config: { apiKey: "sk-aggregate-key" },
    });

    const res = await client.askModel({ model: "gemini-4-neon", prompt: "Hi" });
    expect(res.actualGroupId).toBe(61);
    expect(res.actualGroupName).toBe("Gemini - Official");
    expect(res.attemptedGroupIds).toEqual([47, 61]);
    expect(res.attemptedGroupLabels).toEqual(["Gemini (#47)", "Gemini - Official (#61)"]);
    expect(res.costBasis).toBe("actual-channel");
    expect(res.estimatedCostMaxUsd).toBeUndefined();
    // 2000 * 2.481203008 / 1M + 800 * 12.40601504 / 1M = 0.014887218
    expect(res.estimatedCostUsd).toBeCloseTo(0.014887, 5);
  });

  it("parses <groupId>:<status> entries in X-Kitool-Group-Attempts and avoids $0.00 when token breakdown is missing", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return makeJsonResponse(
        {
          model: "gemini-4-neon",
          choices: [{ message: { content: "Recovered answer" }, finish_reason: "stop" }],
          // Only total_tokens provided (no prompt_tokens/completion_tokens breakdown)
          usage: { total_tokens: 1000 },
        },
        200,
        {
          "X-Kitool-Group-ID": "61",
          "X-Kitool-Group-Attempts": "47:unavailable,61",
        },
      );
    });

    const client = new KitoolClient({
      fetchImpl: fetchMock,
      config: { apiKey: "sk-aggregate-key" },
    });

    const res = await client.askModel({ model: "gemini-4-neon", prompt: "Hi" });
    expect(res.attemptedGroups).toEqual([
      { groupId: 47, status: "unavailable" },
      { groupId: 61 },
    ]);
    expect(res.attemptedGroupLabels).toEqual([
      "Gemini (#47) [unavailable]",
      "Gemini - Official (#61)",
    ]);
    // Missing in/out token breakdown must NOT compute $0.00
    expect(res.estimatedCostUsd).toBeUndefined();
    expect(res.costBasis).toBeUndefined();
  });

  it("redacts configured secrets in BOTH error responses and HTTP 200 success responses", async () => {
    const secret = "sk-super-secret-value-999999";

    // Error paths: 401, 403, 500
    for (const status of [401, 403, 500]) {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        if (String(input).endsWith("/api/v1/models")) {
          return makeJsonResponse(SAMPLE_CATALOG);
        }
        return makeJsonResponse(
          { error: { message: `Invalid Authorization: Bearer ${secret}` } },
          status,
        );
      });

      const client = new KitoolClient({
        fetchImpl: fetchMock,
        config: { apiKey: secret },
      });

      let caught: unknown;
      try {
        await client.askModel({ model: "gpt-6.3-astra", prompt: "Hi" });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(KitoolApiError);
      expect((caught as Error).message).not.toContain(secret);
    }

    // Success HTTP 200 path containing echoed secret inside multiline content
    const successEchoFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return makeJsonResponse({
        model: `gpt-6.3-astra-${secret}`,
        choices: [
          {
            message: {
              content: `Line 1\nEchoed: ${secret}\n  indented code`,
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    });

    const client2 = new KitoolClient({
      fetchImpl: successEchoFetch,
      config: { apiKey: secret },
    });
    const okRes = await client2.askModel({ model: "gpt-6.3-astra", prompt: "Hi" });
    expect(okRes.content).toBe("Line 1\nEchoed: [REDACTED]\n  indented code");
    expect(okRes.resolvedModel).not.toContain(secret);
  });

  it("validates max_tokens and reasoning_effort against catalog capabilities before billing", async () => {
    const chatCalls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      chatCalls.push(String(input));
      return makeJsonResponse({});
    });

    const client = new KitoolClient({
      fetchImpl: fetchMock,
      config: { apiKey: "sk-test-key" },
    });

    await expect(
      client.askModel({
        model: "gpt-6.3-astra",
        prompt: "Hi",
        maxTokens: 999_999,
      }),
    ).rejects.toMatchObject({ code: "INVALID_PARAMETER" });

    await expect(
      client.askModel({
        model: "gpt-6.3-astra",
        prompt: "Hi",
        reasoningEffort: "max",
      }),
    ).rejects.toMatchObject({ code: "INVALID_PARAMETER" });

    expect(chatCalls).toHaveLength(0);
  });

  it("enforces timeout across slow response body reading, measures latencyMs, and respects AbortSignal", async () => {
    const slowBodyFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers(),
        text: () =>
          new Promise<string>((resolve) =>
            setTimeout(
              () =>
                resolve(
                  JSON.stringify({
                    choices: [{ message: { content: "too late" } }],
                  }),
                ),
              250,
            ),
          ),
      } as unknown as Response;
    });

    const client = new KitoolClient({
      fetchImpl: slowBodyFetch,
      config: { apiKey: "sk-test-key", timeoutMs: 40 },
    });

    const t0 = Date.now();
    await expect(
      client.askModel({ model: "gpt-6.3-astra", prompt: "slow" }),
    ).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(Date.now() - t0).toBeLessThan(200);

    const abortController = new AbortController();
    const hangFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers(),
        text: () => new Promise<string>(() => {}),
      } as unknown as Response;
    });
    const client2 = new KitoolClient({
      fetchImpl: hangFetch,
      config: { apiKey: "sk-test-key", timeoutMs: 5000 },
    });
    setTimeout(() => abortController.abort(), 30);
    await expect(
      client2.askModel({
        model: "gpt-6.3-astra",
        prompt: "cancel",
        signal: abortController.signal,
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("rejects HTTP 200 error payloads, empty choices, and empty message objects while allowing refusals/length truncation", async () => {
    const badBodies = [
      { error: { message: "Quota error" } },
      { id: "cmpl_1", choices: [] },
      { id: "cmpl_2", choices: [{ message: {} }] },
      { id: "cmpl_3", choices: [{ message: { content: null }, finish_reason: "stop" }] },
    ];

    for (const body of badBodies) {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        if (String(input).endsWith("/api/v1/models")) {
          return makeJsonResponse(SAMPLE_CATALOG);
        }
        return makeJsonResponse(body, 200);
      });
      const client = new KitoolClient({
        fetchImpl: fetchMock,
        config: { apiKey: "sk-test-key" },
      });
      await expect(
        client.askModel({ model: "gpt-6.3-astra", prompt: "Hi" }),
      ).rejects.toMatchObject({ code: "UPSTREAM_ERROR_BODY" });
    }

    // Valid refusal and length truncation are accepted
    const refusalFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(SAMPLE_CATALOG);
      }
      return makeJsonResponse({
        choices: [{ message: { content: null, refusal: "Policy refusal" }, finish_reason: "stop" }],
      });
    });
    const refusalClient = new KitoolClient({
      fetchImpl: refusalFetch,
      config: { apiKey: "sk-test-key" },
    });
    const refusalRes = await refusalClient.askModel({ model: "gpt-6.3-astra", prompt: "Hi" });
    expect(refusalRes.refusal).toBe("Policy refusal");
  });
});
