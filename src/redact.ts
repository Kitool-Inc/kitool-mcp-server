const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // Authorization headers & Bearer tokens
  {
    regex: /(authorization\s*[:=]\s*bearer\s+)[^\s"',;}\]]+/gi,
    replacement: "$1[REDACTED]",
  },
  {
    regex: /\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
    replacement: "$1[REDACTED]",
  },
  // Common provider/gateway API key prefixes
  {
    regex: /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,})\b/g,
    replacement: "[REDACTED]",
  },
  // Query or JSON-style inline secret fields
  {
    regex: /(["']?(?:api[_-]?key|access[_-]?token|auth[_-]?token|authorization|secret|password|token)["']?\s*[:=]\s*["']?)([^\s"',;}\]]{6,})(["']?)/gi,
    replacement: "$1[REDACTED]$3",
  },
  // Embedded credentials in URLs: https://user:pass@host
  {
    regex: /(https?:\/\/)([^\s/@:]+:[^\s/@]+@)/gi,
    replacement: "$1[REDACTED]@",
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeUniqueSecrets(
  secrets: ReadonlyArray<string | undefined>,
): string[] {
  return Array.from(
    new Set(
      secrets
        .map((s) => s?.trim())
        .filter((s): s is string => Boolean(s && s.length >= 4)),
    ),
  ).sort((a, b) => b.length - a.length);
}

/**
 * Exact redaction of configured API keys in successful model outputs.
 * Preserves newlines, Markdown formatting, code indentation, and full content length.
 */
export function redactConfiguredSecrets(
  input: string,
  secrets: ReadonlyArray<string | undefined> = [],
): string {
  if (!input) {
    return input;
  }

  const uniqueSecrets = normalizeUniqueSecrets(secrets);
  if (uniqueSecrets.length === 0) {
    return input;
  }

  let output = input;
  for (const secret of uniqueSecrets) {
    output = output.replace(new RegExp(escapeRegExp(secret), "g"), "[REDACTED]");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      output = output.replace(new RegExp(escapeRegExp(encoded), "g"), "[REDACTED]");
    }
  }
  return output;
}

/**
 * Aggressive redaction + whitespace normalization + truncation for error messages and logs.
 */
export function redactErrorText(
  input: string,
  secrets: ReadonlyArray<string | undefined> = [],
  maxLength = 240,
): string {
  let output = input.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
  output = redactConfiguredSecrets(output, secrets);

  for (const { regex, replacement } of SECRET_PATTERNS) {
    output = output.replace(regex, replacement);
  }

  if (maxLength > 0 && output.length > maxLength) {
    return `${output.slice(0, Math.max(0, maxLength - 3))}...`;
  }

  return output;
}

/** Backward-compatible alias for redactErrorText. */
export const redactSensitiveText = redactErrorText;
