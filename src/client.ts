import {
  DEFAULT_KITOOL_BASE_URL,
  KitoolConfig,
  PROVIDER_KEY_ENV_MAP,
  getAllConfiguredSecrets,
  loadConfig,
  sanitizeUrlForLog,
} from "./config.js";
import { calculateTokenCost } from "./formatting.js";
import { redactConfiguredSecrets, redactErrorText } from "./redact.js";
import {
  KitoolCatalogEnvelopeSchema,
  parseAvailableModelsPayload,
  parseCatalogModels,
  validateChatCompletionPayload,
} from "./schemas.js";
import {
  AskModelRequest,
  AskModelResult,
  AvailableModelsResponse,
  ChatCompletionChoice,
  ChatCompletionResponse,
  KitoolGroup,
  KitoolGroupAttempt,
  KitoolModel,
  KitoolModelsResponse,
} from "./types.js";
import { getPackageVersion } from "./version.js";

export type FetchLike = typeof fetch;

export class KitoolApiError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly detail?: string;

  constructor(
    message: string,
    options?: { status?: number; code?: string; detail?: string },
  ) {
    super(message);
    this.name = "KitoolApiError";
    this.status = options?.status;
    this.code = options?.code;
    this.detail = options?.detail;
  }
}

export interface KitoolClientOptions {
  config?: Partial<KitoolConfig>;
  fetchImpl?: FetchLike;
}

interface CatalogCacheEntry {
  fetchedAt: number;
  data: KitoolModelsResponse;
}

export function inferProviderFromModelId(modelId: string): string | undefined {
  const normalized = modelId.trim().toLowerCase();
  if (normalized.includes("/")) {
    const prefix = normalized.split("/")[0];
    if (prefix === "google") return "gemini";
    if (prefix === "xai") return "grok";
    if (prefix === "zhipuai") return "glm";
    if (prefix === "moonshotai") return "kimi";
    if (prefix === "alibaba") return normalized.includes("wan") ? "wan" : "qwen";
    return prefix;
  }
  if (
    normalized.startsWith("gpt-") ||
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4")
  ) {
    return "openai";
  }
  if (normalized.startsWith("claude-")) return "anthropic";
  if (normalized.startsWith("gemini-")) return "gemini";
  if (normalized.startsWith("grok-")) return "grok";
  if (normalized.startsWith("deepseek-")) return "deepseek";
  if (normalized.startsWith("qwen")) return "qwen";
  if (normalized.startsWith("glm-")) return "glm";
  if (normalized.startsWith("kimi-")) return "kimi";
  if (normalized.includes("wan")) return "wan";
  return undefined;
}

function extractMessageText(choice?: ChatCompletionChoice): string {
  const content = choice?.message?.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function extractActualCost(payload: ChatCompletionResponse): number | undefined {
  const candidates = [
    payload.usage?.cost,
    payload.usage?.total_cost,
    payload.cost,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c) && c >= 0) {
      return c;
    }
  }
  return undefined;
}

function parsePositiveHeaderInt(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function parseAttemptedGroups(
  raw: string | null | undefined,
): KitoolGroupAttempt[] | undefined {
  if (!raw) return undefined;
  const attempts: KitoolGroupAttempt[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    const match = /^(\d+)(?::([a-zA-Z0-9_-]+))?$/.exec(trimmed);
    if (!match) continue;
    const groupId = Number.parseInt(match[1]!, 10);
    if (!Number.isSafeInteger(groupId) || groupId <= 0) continue;
    const status = match[2]?.toLowerCase();
    attempts.push(status ? { groupId, status } : { groupId });
  }
  return attempts.length > 0 ? attempts : undefined;
}

function extractSanitizedErrorSummary(
  rawText: string,
  status: number,
  statusText: string,
  secrets: ReadonlyArray<string>,
): string {
  let rawMessage = "";
  if (rawText.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { message?: unknown; code?: unknown } | unknown;
        message?: unknown;
      };
      if (typeof parsed.error === "string") {
        rawMessage = parsed.error;
      } else if (
        parsed.error &&
        typeof parsed.error === "object" &&
        typeof (parsed.error as { message?: unknown }).message === "string"
      ) {
        rawMessage = (parsed.error as { message: string }).message;
      } else if (typeof parsed.message === "string") {
        rawMessage = parsed.message;
      } else {
        rawMessage = rawText;
      }
    } catch {
      rawMessage = rawText;
    }
  } else {
    rawMessage = statusText || `HTTP ${status}`;
  }

  return redactErrorText(rawMessage, secrets, 180);
}

interface HttpTextResult {
  ok: boolean;
  status: number;
  statusText: string;
  bodyText: string;
  latencyMs: number;
  /** Whitelisted Kitool aggregate routing headers (never expose auth/cookie headers). */
  kitoolGroupId?: number;
  kitoolGroupAttempts?: KitoolGroupAttempt[];
}

export class KitoolClient {
  readonly config: KitoolConfig;
  private readonly fetchImpl: FetchLike;
  private readonly userAgent: string;
  private catalogCache?: CatalogCacheEntry;
  private inflightCatalogPromise?: Promise<KitoolModelsResponse>;

  constructor(options: KitoolClientOptions = {}) {
    this.config = loadConfig(process.env, options.config);
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.userAgent = `kitool-mcp-server/${getPackageVersion()}`;
  }

  getConfiguredSecrets(): string[] {
    return getAllConfiguredSecrets(this.config);
  }

  hasAnyApiKey(): boolean {
    return (
      Boolean(this.config.apiKey) ||
      Object.keys(this.config.providerApiKeys).length > 0
    );
  }

  sanitizeText(text: string, maxLength = 240): string {
    return redactErrorText(text, this.getConfiguredSecrets(), maxLength);
  }

  redactOutputSecrets(text: string): string {
    return redactConfiguredSecrets(text, this.getConfiguredSecrets());
  }

  /**
   * Executes an HTTP request where the timeout AND optional caller AbortSignal
   * cover BOTH the initial fetch and reading the full response body.
   */
  private async requestTextWithTimeout(
    url: string,
    init: RequestInit,
    externalSignal?: AbortSignal,
  ): Promise<HttpTextResult> {
    if (externalSignal?.aborted) {
      throw new KitoolApiError("Request was cancelled by the MCP client.", {
        code: "CANCELLED",
      });
    }

    const controller = new AbortController();
    let timedOut = false;
    let cancelledByClient = false;

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.config.timeoutMs);

    const onExternalAbort = () => {
      cancelledByClient = true;
      controller.abort();
    };
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    const startedAt = Date.now();

    try {
      const headers = new Headers(init.headers);
      if (!headers.has("User-Agent")) {
        headers.set("User-Agent", this.userAgent);
      }

      const response = await this.fetchImpl(url, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const responseHeaders = response.headers;
      const kitoolGroupId =
        responseHeaders && typeof responseHeaders.get === "function"
          ? parsePositiveHeaderInt(responseHeaders.get("x-kitool-group-id"))
          : undefined;
      const kitoolGroupAttempts =
        responseHeaders && typeof responseHeaders.get === "function"
          ? parseAttemptedGroups(responseHeaders.get("x-kitool-group-attempts"))
          : undefined;

      // Keep timer active through body reading by racing response.text() against the abort signal.
      const bodyText = await new Promise<string>((resolve, reject) => {
        if (controller.signal.aborted) {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
          return;
        }

        const onBodyAbort = () => {
          const abortErr = new Error("Aborted while reading response body");
          abortErr.name = "AbortError";
          reject(abortErr);
        };
        controller.signal.addEventListener("abort", onBodyAbort, { once: true });

        response
          .text()
          .then((text) => {
            controller.signal.removeEventListener("abort", onBodyAbort);
            resolve(text);
          })
          .catch((err) => {
            controller.signal.removeEventListener("abort", onBodyAbort);
            reject(err);
          });
      });

      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        bodyText,
        latencyMs: Date.now() - startedAt,
        kitoolGroupId,
        kitoolGroupAttempts,
      };
    } catch (error) {
      const safeUrl = sanitizeUrlForLog(url);
      if (cancelledByClient) {
        throw new KitoolApiError("Request was cancelled by the MCP client.", {
          code: "CANCELLED",
        });
      }
      if (timedOut || (error instanceof Error && error.name === "AbortError")) {
        throw new KitoolApiError(
          `Request to ${safeUrl} timed out after ${this.config.timeoutMs} ms. Increase KITOOL_TIMEOUT_MS if using a slow reasoning model.`,
          { code: "TIMEOUT" },
        );
      }
      const rawMessage = error instanceof Error ? error.message : String(error);
      throw new KitoolApiError(
        `Network error calling ${safeUrl}: ${this.sanitizeText(rawMessage, 180)}`,
        { code: "NETWORK_ERROR" },
      );
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  async getModelsCatalog(options?: {
    refresh?: boolean;
    signal?: AbortSignal;
  }): Promise<KitoolModelsResponse> {
    const now = Date.now();
    if (
      !options?.refresh &&
      this.catalogCache &&
      now - this.catalogCache.fetchedAt < this.config.cacheTtlMs
    ) {
      return this.catalogCache.data;
    }

    if (!options?.refresh && this.inflightCatalogPromise) {
      return this.inflightCatalogPromise;
    }

    const url = `${this.config.baseUrl}/api/v1/models`;
    const fetchPromise = (async (): Promise<KitoolModelsResponse> => {
      const res = await this.requestTextWithTimeout(
        url,
        {
          method: "GET",
          headers: { Accept: "application/json" },
        },
        options?.signal,
      );

      if (!res.ok) {
        const detail = extractSanitizedErrorSummary(
          res.bodyText,
          res.status,
          res.statusText,
          this.getConfiguredSecrets(),
        );
        throw new KitoolApiError(
          `Failed to fetch Kitool model catalog (${res.status}): ${detail}`,
          { status: res.status, detail },
        );
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(res.bodyText);
      } catch {
        throw new KitoolApiError(
          `Invalid JSON returned by ${sanitizeUrlForLog(url)}.`,
          { code: "INVALID_RESPONSE" },
        );
      }

      const envelope = KitoolCatalogEnvelopeSchema.safeParse(rawJson);
      if (!envelope.success) {
        throw new KitoolApiError(
          `Unexpected response shape from ${sanitizeUrlForLog(url)}: missing "data" array.`,
          { code: "INVALID_RESPONSE" },
        );
      }

      const { models, skippedCount } = parseCatalogModels(envelope.data.data);
      if (skippedCount > 0) {
        console.error(
          `[kitool-mcp-server] Skipped ${skippedCount} malformed model entry(s) from /api/v1/models.`,
        );
      }

      const catalog: KitoolModelsResponse = {
        object: envelope.data.object,
        provider: envelope.data.provider,
        base_url: envelope.data.base_url,
        updated_at: envelope.data.updated_at,
        currency: envelope.data.currency,
        pricing_unit: envelope.data.pricing_unit,
        active_vendors: envelope.data.active_vendors,
        data: models,
      };

      this.catalogCache = { fetchedAt: Date.now(), data: catalog };
      return catalog;
    })();

    if (!options?.refresh) {
      this.inflightCatalogPromise = fetchPromise;
    }

    try {
      return await fetchPromise;
    } finally {
      if (this.inflightCatalogPromise === fetchPromise) {
        this.inflightCatalogPromise = undefined;
      }
    }
  }

  async findModel(
    idOrName: string,
    options?: { refresh?: boolean; signal?: AbortSignal },
  ): Promise<KitoolModel | undefined> {
    const catalog = await this.getModelsCatalog(options);
    const query = idOrName.trim().toLowerCase();
    if (!query) {
      return undefined;
    }

    return (
      catalog.data.find((m) => m.id.toLowerCase() === query) ??
      catalog.data.find((m) => m.canonical_id?.toLowerCase() === query) ??
      catalog.data.find((m) => m.name.toLowerCase() === query)
    );
  }

  resolveApiKey(provider?: string): { apiKey?: string; envVarHint: string } {
    const normalizedProvider = provider?.trim().toLowerCase();
    const providerEnvName = normalizedProvider
      ? PROVIDER_KEY_ENV_MAP[normalizedProvider]
      : undefined;

    if (normalizedProvider && this.config.providerApiKeys[normalizedProvider]) {
      return {
        apiKey: this.config.providerApiKeys[normalizedProvider],
        envVarHint: providerEnvName ?? "KITOOL_API_KEY",
      };
    }

    if (this.config.apiKey) {
      return {
        apiKey: this.config.apiKey,
        envVarHint: providerEnvName
          ? `${providerEnvName} or KITOOL_API_KEY`
          : "KITOOL_API_KEY",
      };
    }

    return {
      apiKey: undefined,
      envVarHint: providerEnvName
        ? `${providerEnvName} (or KITOOL_API_KEY)`
        : "KITOOL_API_KEY",
    };
  }

  /**
   * Queries GET /v1/models with an active Kitool API key (default aggregate/single key,
   * or an explicit provider-specific key override) to list models authorized for that key.
   */
  async getAvailableModels(options?: {
    keyProvider?: string;
    signal?: AbortSignal;
  }): Promise<AvailableModelsResponse> {
    if (!this.hasAnyApiKey()) {
      throw new KitoolApiError(
        `Missing Kitool API key. Set KITOOL_API_KEY (recommended: a single Kitool Aggregate Key from ${DEFAULT_KITOOL_BASE_URL}/keys) to inspect authorized models.`,
        { status: 401, code: "MISSING_API_KEY" },
      );
    }

    let apiKey: string | undefined;
    let keySource: string;

    if (options?.keyProvider?.trim()) {
      const norm = options.keyProvider.trim().toLowerCase();
      const envName = PROVIDER_KEY_ENV_MAP[norm];
      const specific = this.config.providerApiKeys[norm];
      if (specific) {
        apiKey = specific;
        keySource = envName ?? `KITOOL_${norm.toUpperCase()}_API_KEY`;
      } else if (this.config.apiKey) {
        apiKey = this.config.apiKey;
        keySource = "KITOOL_API_KEY";
      } else {
        throw new KitoolApiError(
          `No key configured for key_provider="${options.keyProvider}". Set ${envName ?? "KITOOL_API_KEY"} or KITOOL_API_KEY.`,
          { status: 401, code: "MISSING_API_KEY" },
        );
      }
    } else if (this.config.apiKey) {
      apiKey = this.config.apiKey;
      keySource = "KITOOL_API_KEY";
    } else {
      // No default KITOOL_API_KEY, inspect configured provider-specific keys
      const uniqueEnvToKey = new Map<string, string>();
      for (const [provider, key] of Object.entries(this.config.providerApiKeys)) {
        const envName = PROVIDER_KEY_ENV_MAP[provider] ?? provider;
        if (!uniqueEnvToKey.has(envName)) {
          uniqueEnvToKey.set(envName, key);
        }
      }
      if (uniqueEnvToKey.size === 1) {
        const [onlyEnv, onlyKey] = Array.from(uniqueEnvToKey.entries())[0]!;
        apiKey = onlyKey;
        keySource = onlyEnv;
      } else {
        const configuredEnvs = Array.from(uniqueEnvToKey.keys()).join(", ");
        throw new KitoolApiError(
          `Multiple provider-specific keys are configured (${configuredEnvs}) without a default KITOOL_API_KEY. Pass key_provider (e.g. 'openai' or 'gemini') to inspect a specific key, or configure a single Kitool Aggregate Key in KITOOL_API_KEY.`,
          { status: 400, code: "AMBIGUOUS_API_KEY" },
        );
      }
    }

    const url = `${this.config.baseUrl}/v1/models`;
    const res = await this.requestTextWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
      },
      options?.signal,
    );

    if (!res.ok) {
      if (res.status === 401) {
        throw new KitoolApiError(
          `Authentication failed (401) for ${keySource}. Verify your Kitool API key at ${DEFAULT_KITOOL_BASE_URL}/keys (note: use a Kitool key, not a raw OpenAI/Anthropic/Google key).`,
          { status: 401, code: "UNAUTHORIZED" },
        );
      }
      if (res.status === 403) {
        const insufficientBalance = /INSUFFICIENT_BALANCE/i.test(res.bodyText);
        if (insufficientBalance) {
          throw new KitoolApiError(
            `Access blocked (403 INSUFFICIENT_BALANCE) for ${keySource}. Top up your Kitool balance at ${DEFAULT_KITOOL_BASE_URL} to enable pay-as-you-go channels.`,
            { status: 403, code: "INSUFFICIENT_BALANCE" },
          );
        }
        throw new KitoolApiError(
          `Permission denied (403) querying /v1/models with ${keySource}. Verify that the key is enabled and assigned to at least one channel group at ${DEFAULT_KITOOL_BASE_URL}/keys.`,
          { status: 403, code: "FORBIDDEN" },
        );
      }

      const safeDetail = extractSanitizedErrorSummary(
        res.bodyText,
        res.status,
        res.statusText,
        this.getConfiguredSecrets(),
      );
      throw new KitoolApiError(
        `Failed to query authorized models (${res.status}): ${safeDetail}`,
        { status: res.status, detail: safeDetail },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(res.bodyText);
    } catch {
      throw new KitoolApiError(
        `Upstream returned HTTP 200 with invalid JSON from ${sanitizeUrlForLog(url)}.`,
        { status: 200, code: "INVALID_RESPONSE" },
      );
    }

    const parsed = parseAvailableModelsPayload(rawJson);
    if (!parsed.ok) {
      throw new KitoolApiError(
        `Upstream error from /v1/models: ${this.sanitizeText(parsed.error, 180)}`,
        { status: 200, code: "UPSTREAM_ERROR_BODY" },
      );
    }

    if (parsed.data.skippedCount > 0) {
      console.error(
        `[kitool-mcp-server] Skipped ${parsed.data.skippedCount} malformed model entry(s) from /v1/models.`,
      );
    }

    const isAggregateKey =
      parsed.data.aggregate_incomplete ||
      parsed.data.entries.some(
        (entry) =>
          Array.isArray(entry.aggregate_groups) && entry.aggregate_groups.length > 0,
      );

    return {
      object: parsed.data.object,
      data: parsed.data.entries,
      aggregate_incomplete: parsed.data.aggregate_incomplete,
      aggregate_incomplete_group_ids: parsed.data.aggregate_incomplete_group_ids,
      isAggregateKey,
      keySource,
    };
  }

  async askModel(request: AskModelRequest): Promise<AskModelResult> {
    const inferredProvider = inferProviderFromModelId(request.model);

    // Fast-fail BEFORE any network request when zero API keys are configured.
    if (!this.hasAnyApiKey()) {
      const { envVarHint } = this.resolveApiKey(inferredProvider);
      throw new KitoolApiError(
        `Missing Kitool API key for "${request.model}". Set ${envVarHint} in your MCP client configuration (recommended: a single Kitool Aggregate Key from ${DEFAULT_KITOOL_BASE_URL}/keys).`,
        { status: 401, code: "MISSING_API_KEY" },
      );
    }

    let modelMeta: KitoolModel | undefined;
    if (request.resolvedModelMeta !== undefined) {
      modelMeta = request.resolvedModelMeta ?? undefined;
    } else {
      try {
        modelMeta = await this.findModel(request.model, { signal: request.signal });
      } catch (error) {
        if (error instanceof KitoolApiError && error.code === "CANCELLED") {
          throw error;
        }
        // Single ask_model allows direct pass-through calls even if the public catalog is temporarily unreachable.
      }
    }

    if (modelMeta && modelMeta.type && modelMeta.type !== "chat") {
      throw new KitoolApiError(
        `Model "${modelMeta.id}" is a "${modelMeta.type}" model, not a chat model. Use list_models(type="chat") or list_available_models to pick a chat-compatible model.`,
        { code: "UNSUPPORTED_MODEL_TYPE" },
      );
    }

    // Validate request parameters against live catalog model capabilities before billing.
    if (
      typeof request.maxTokens === "number" &&
      typeof modelMeta?.max_output_tokens === "number" &&
      request.maxTokens > modelMeta.max_output_tokens
    ) {
      throw new KitoolApiError(
        `Requested max_tokens (${request.maxTokens}) exceeds "${modelMeta.id}" limit (${modelMeta.max_output_tokens}).`,
        { code: "INVALID_PARAMETER" },
      );
    }

    if (
      request.reasoningEffort &&
      modelMeta?.capabilities &&
      modelMeta.capabilities.reasoning_efforts &&
      modelMeta.capabilities.reasoning_efforts.length > 0 &&
      !modelMeta.capabilities.reasoning_efforts.includes(request.reasoningEffort)
    ) {
      throw new KitoolApiError(
        `Unsupported reasoning_effort "${request.reasoningEffort}" for "${modelMeta.id}". Supported values: ${modelMeta.capabilities.reasoning_efforts.join(", ")}.`,
        { code: "INVALID_PARAMETER" },
      );
    }

    const provider = modelMeta?.provider ?? inferredProvider;
    const { apiKey, envVarHint } = this.resolveApiKey(provider);

    if (!apiKey) {
      const groupList =
        modelMeta?.groups?.map((g) => g.name).join(", ") ||
        provider ||
        "the target model";
      throw new KitoolApiError(
        `Missing Kitool API key for "${request.model}". Set ${envVarHint} in your MCP client configuration. Create an Aggregate Key or channel key for ${groupList} at ${DEFAULT_KITOOL_BASE_URL}/keys.`,
        { status: 401, code: "MISSING_API_KEY" },
      );
    }

    const messages: Array<{ role: "system" | "user"; content: string }> = [];
    if (request.systemPrompt?.trim()) {
      messages.push({ role: "system", content: request.systemPrompt.trim() });
    }
    messages.push({ role: "user", content: request.prompt });

    const body: Record<string, unknown> = {
      model: modelMeta?.id ?? request.model.trim(),
      messages,
      stream: false,
    };

    if (typeof request.temperature === "number") {
      body.temperature = request.temperature;
    }
    if (typeof request.maxTokens === "number") {
      body.max_tokens = request.maxTokens;
    }
    if (request.reasoningEffort) {
      body.reasoning_effort = request.reasoningEffort;
    }

    const url = `${this.config.baseUrl}/v1/chat/completions`;
    const res = await this.requestTextWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      },
      request.signal,
    );

    if (!res.ok) {
      // Never echo arbitrary upstream text on 401/403 so echoed credentials or tokens cannot leak to the agent.
      if (res.status === 401) {
        throw new KitoolApiError(
          `Authentication failed (401) for "${request.model}". Verify that ${envVarHint} is a valid Kitool API key at ${DEFAULT_KITOOL_BASE_URL}/keys.`,
          { status: 401, code: "UNAUTHORIZED" },
        );
      }
      if (res.status === 403) {
        const groupsHint = modelMeta?.groups?.length
          ? ` Allowed groups for this model: ${modelMeta.groups.map((g) => g.name).join(", ")}.`
          : "";
        throw new KitoolApiError(
          `Permission denied (403) for "${request.model}".${groupsHint} Run list_available_models to see models authorized for your current key, or add a matching group at ${DEFAULT_KITOOL_BASE_URL}/keys.`,
          { status: 403, code: "FORBIDDEN" },
        );
      }

      const safeDetail = extractSanitizedErrorSummary(
        res.bodyText,
        res.status,
        res.statusText,
        this.getConfiguredSecrets(),
      );

      if (res.status === 404) {
        throw new KitoolApiError(
          `Endpoint or model not found (404) for "${request.model}": ${safeDetail}. Check KITOOL_BASE_URL (${sanitizeUrlForLog(this.config.baseUrl)}) and verify the model ID with list_available_models or list_models.`,
          { status: 404, code: "NOT_FOUND", detail: safeDetail },
        );
      }
      if (res.status === 429) {
        throw new KitoolApiError(
          `Rate limit or quota exceeded (429) for "${request.model}": ${safeDetail}. Retry shortly or check your balance at ${DEFAULT_KITOOL_BASE_URL}.`,
          { status: 429, code: "RATE_LIMITED", detail: safeDetail },
        );
      }
      throw new KitoolApiError(
        `Kitool API error (${res.status}) for "${request.model}": ${safeDetail}`,
        { status: res.status, detail: safeDetail },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(res.bodyText);
    } catch {
      throw new KitoolApiError(
        `Upstream returned HTTP 200 with invalid JSON for "${request.model}".`,
        { status: 200, code: "INVALID_RESPONSE" },
      );
    }

    const validated = validateChatCompletionPayload(rawJson);
    if (!validated.ok) {
      throw new KitoolApiError(
        `Upstream error for "${request.model}": ${this.sanitizeText(validated.error, 180)}`,
        { status: 200, code: "UPSTREAM_ERROR_BODY" },
      );
    }

    const payload = validated.data;
    const choice = payload.choices?.[0];
    const rawContent = extractMessageText(choice);
    const rawRefusal =
      typeof choice?.message?.refusal === "string" &&
      choice.message.refusal.trim().length > 0
        ? choice.message.refusal.trim()
        : undefined;
    const rawReasoningContent =
      typeof choice?.message?.reasoning_content === "string" &&
      choice.message.reasoning_content.trim().length > 0
        ? choice.message.reasoning_content
        : undefined;

    // Exact secret redaction on all successful output fields (preserves formatting & length).
    const content = this.redactOutputSecrets(rawContent);
    const refusal = rawRefusal ? this.redactOutputSecrets(rawRefusal) : undefined;
    const reasoningContent = rawReasoningContent
      ? this.redactOutputSecrets(rawReasoningContent)
      : undefined;
    const resolvedModel = this.redactOutputSecrets(
      payload.model ?? modelMeta?.id ?? request.model,
    );
    const finishReason =
      typeof choice?.finish_reason === "string"
        ? this.redactOutputSecrets(choice.finish_reason)
        : null;

    // Resolve actual channel group from X-Kitool-Group-ID & X-Kitool-Group-Attempts headers.
    const actualGroupId = res.kitoolGroupId;
    const actualGroup: KitoolGroup | undefined =
      typeof actualGroupId === "number"
        ? modelMeta?.groups?.find((g) => g.id === actualGroupId)
        : undefined;
    const actualGroupName = actualGroup?.name;

    const attemptedGroups = res.kitoolGroupAttempts;
    const attemptedGroupIds = attemptedGroups?.map((a) => a.groupId);
    const attemptedGroupLabels = attemptedGroups?.map((attempt) => {
      const matched = modelMeta?.groups?.find((g) => g.id === attempt.groupId);
      const baseName = matched
        ? `${matched.name} (#${attempt.groupId})`
        : `#${attempt.groupId}`;
      return attempt.status ? `${baseName} [${attempt.status}]` : baseName;
    });

    const actualCostUsd = extractActualCost(payload);
    let estimatedCostUsd: number | undefined;
    let estimatedCostMaxUsd: number | undefined;
    let officialCostUsd: number | undefined;
    let costBasis: AskModelResult["costBasis"];

    const hasTokenBreakdown =
      typeof payload.usage?.prompt_tokens === "number" &&
      Number.isFinite(payload.usage.prompt_tokens) &&
      typeof payload.usage?.completion_tokens === "number" &&
      Number.isFinite(payload.usage.completion_tokens);

    if (actualCostUsd !== undefined) {
      costBasis = "actual-api";
    } else if (modelMeta && hasTokenBreakdown && payload.usage) {
      const usageInput = {
        inputTokens: payload.usage.prompt_tokens!,
        outputTokens: payload.usage.completion_tokens!,
        cachedInputTokens: payload.usage.prompt_tokens_details?.cached_tokens ?? 0,
      };
      if (actualGroup) {
        const groupCosts = calculateTokenCost(modelMeta, usageInput, {
          group: actualGroup,
        });
        if (groupCosts.basis === "selected-group") {
          estimatedCostUsd = groupCosts.kitoolCostUsd;
          officialCostUsd = groupCosts.officialCostUsd;
          costBasis = "actual-channel";
        }
      }
      if (costBasis === undefined) {
        const fallbackCosts = calculateTokenCost(modelMeta, usageInput);
        estimatedCostUsd = fallbackCosts.kitoolCostUsd;
        estimatedCostMaxUsd = fallbackCosts.kitoolMaxCostUsd;
        officialCostUsd = fallbackCosts.officialCostUsd;
        if (fallbackCosts.basis === "channel-range") {
          costBasis = "channel-range";
        } else if (fallbackCosts.basis === "single-channel") {
          costBasis = "single-channel";
        }
      }
    }

    return {
      requestedModel: request.model,
      resolvedModel,
      provider,
      content,
      refusal,
      reasoningContent,
      finishReason,
      latencyMs: res.latencyMs,
      usage: payload.usage,
      actualGroupId,
      actualGroupName,
      attemptedGroups,
      attemptedGroupIds,
      attemptedGroupLabels,
      actualCostUsd,
      estimatedCostUsd,
      estimatedCostMaxUsd,
      officialCostUsd,
      costBasis,
    };
  }
}
