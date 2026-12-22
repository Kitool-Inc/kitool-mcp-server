export const DEFAULT_KITOOL_BASE_URL = "https://kitool.ai";
export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_CACHE_TTL_MS = 300_000;

export const PROVIDER_KEY_ENV_MAP: Record<string, string> = {
  openai: "KITOOL_OPENAI_API_KEY",
  anthropic: "KITOOL_ANTHROPIC_API_KEY",
  gemini: "KITOOL_GEMINI_API_KEY",
  google: "KITOOL_GEMINI_API_KEY",
  grok: "KITOOL_GROK_API_KEY",
  xai: "KITOOL_GROK_API_KEY",
  deepseek: "KITOOL_DEEPSEEK_API_KEY",
  qwen: "KITOOL_QWEN_API_KEY",
  alibaba: "KITOOL_QWEN_API_KEY",
  glm: "KITOOL_GLM_API_KEY",
  zhipu: "KITOOL_GLM_API_KEY",
  kimi: "KITOOL_KIMI_API_KEY",
  moonshotai: "KITOOL_KIMI_API_KEY",
  wan: "KITOOL_WAN_API_KEY",
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface KitoolConfig {
  baseUrl: string;
  apiKey?: string;
  providerApiKeys: Record<string, string>;
  timeoutMs: number;
  cacheTtlMs: number;
}

export function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return LOOPBACK_HOSTS.has(lower) || lower.endsWith(".localhost");
}

export function normalizeBaseUrl(
  rawUrl?: string,
  options?: { allowInsecureHttp?: boolean },
): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return DEFAULT_KITOOL_BASE_URL;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      `Invalid KITOOL_BASE_URL: must be a valid HTTPS URL (e.g. "${DEFAULT_KITOOL_BASE_URL}").`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      "Invalid KITOOL_BASE_URL: embedded credentials (username/password) in URL are not allowed.",
    );
  }

  if (parsed.protocol !== "https:") {
    const allowedHttp =
      parsed.protocol === "http:" &&
      (isLoopbackHostname(parsed.hostname) || options?.allowInsecureHttp === true);

    if (!allowedHttp) {
      throw new Error(
        `Invalid KITOOL_BASE_URL protocol "${parsed.protocol}": HTTPS is required for non-local hosts. Set KITOOL_ALLOW_INSECURE_HTTP=true only for trusted private development endpoints.`,
      );
    }
  }

  // Strip search/hash, trailing slashes, and an accidental /v1 suffix so callers
  // can pass either https://kitool.ai or https://kitool.ai/v1 without breaking /api/v1/models.
  const cleanPath = parsed.pathname
    .replace(/\/+$/, "")
    .replace(/\/v1$/i, "");

  return `${parsed.origin}${cleanPath}`;
}

export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    // Return origin only so custom proxy path segments containing tokens are never leaked to logs or tool output.
    return parsed.origin;
  } catch {
    return "[invalid-url]";
  }
}

export function getConfiguredProviderKeyEnvNames(config: KitoolConfig): string[] {
  const envNames = new Set<string>();
  for (const provider of Object.keys(config.providerApiKeys)) {
    const envName = PROVIDER_KEY_ENV_MAP[provider];
    if (envName) {
      envNames.add(envName);
    }
  }
  return Array.from(envNames).sort();
}

function parsePositiveInt(
  rawValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!rawValue) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed) || parsed < min) {
    return fallback;
  }
  return Math.min(parsed, max);
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: Partial<KitoolConfig> = {},
): KitoolConfig {
  const providerApiKeys: Record<string, string> = {};

  for (const [provider, envName] of Object.entries(PROVIDER_KEY_ENV_MAP)) {
    const value = env[envName]?.trim();
    if (value) {
      providerApiKeys[provider] = value;
    }
  }

  if (overrides.providerApiKeys) {
    for (const [provider, key] of Object.entries(overrides.providerApiKeys)) {
      const cleaned = key.trim();
      if (cleaned) {
        providerApiKeys[provider.toLowerCase()] = cleaned;
      } else {
        delete providerApiKeys[provider.toLowerCase()];
      }
    }
  }

  const baseApiKey = (overrides.apiKey ?? env.KITOOL_API_KEY)?.trim();
  const allowInsecureHttp =
    env.KITOOL_ALLOW_INSECURE_HTTP?.trim().toLowerCase() === "true";

  return {
    baseUrl: normalizeBaseUrl(overrides.baseUrl ?? env.KITOOL_BASE_URL, {
      allowInsecureHttp,
    }),
    apiKey: baseApiKey && baseApiKey.length > 0 ? baseApiKey : undefined,
    providerApiKeys,
    timeoutMs:
      overrides.timeoutMs ??
      parsePositiveInt(env.KITOOL_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 1_000, 300_000),
    cacheTtlMs:
      overrides.cacheTtlMs ??
      parsePositiveInt(env.KITOOL_CACHE_TTL_MS, DEFAULT_CACHE_TTL_MS, 0, 3_600_000),
  };
}

export function getAllConfiguredSecrets(config: KitoolConfig): string[] {
  const secrets: string[] = [];
  if (config.apiKey) {
    secrets.push(config.apiKey);
  }
  for (const value of Object.values(config.providerApiKeys)) {
    if (value) {
      secrets.push(value);
    }
  }
  return secrets;
}
