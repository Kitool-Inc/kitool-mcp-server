# Kitool MCP Server

[![npm version](https://img.shields.io/npm/v/kitool-mcp-server.svg)](https://www.npmjs.com/package/kitool-mcp-server)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/Kitool-Inc/kitool-mcp-server/blob/main/LICENSE)
[![MCP Registry](https://img.shields.io/badge/MCP-Official%20Registry-black.svg)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Kitool-Inc%2Fkitool-mcp-server/versions/latest)
[![Glama MCP Server](https://img.shields.io/badge/Glama-MCP%20Directory-0f172a.svg)](https://glama.ai/mcp/servers/Kitool-Inc/kitool-mcp-server)

<a href="https://glama.ai/mcp/servers/Kitool-Inc/kitool-mcp-server">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/Kitool-Inc/kitool-mcp-server/badge" alt="Kitool MCP Server" />
</a>

**One MCP. One Kitool API Key. Multiple AI Models.**

Official Model Context Protocol (MCP) server for **[Kitool.AI](https://kitool.ai)** — a unified, pay-as-you-go AI API gateway ($0/month fixed fee) giving your AI coding agent access to OpenAI GPT, Anthropic Claude, Google Gemini, xAI Grok, DeepSeek, Alibaba Qwen & Wan, Zhipu GLM, and Moonshot Kimi models.

- **Zero-key model discovery & live pricing**: Browse all models, endpoints, and official-rate comparisons immediately (`list_models`, `get_model`, `compare_models`)
- **One Aggregate Key for every provider**: Configure a single **Kitool Aggregate Key** in `KITOOL_API_KEY` to query multiple providers with automatic channel priority, failover, and per-call channel attribution (`list_available_models`, `ask_model`, `compare_answers`)
- **Per-provider keys still supported**: Existing users with group-scoped keys can optionally set `KITOOL_<PROVIDER>_API_KEY` overrides

---

## Quick Start

Model discovery, specs, and pricing comparison (`list_models`, `get_model`, `compare_models`) work **immediately with zero API key setup**.

To inspect authorized models (`list_available_models`) or query LLMs (`ask_model`, `compare_answers`), create a **Kitool API key** (recommended: a single **Aggregate Key** with your preferred model groups) at [kitool.ai/keys](https://kitool.ai/keys).

> **Security & Key Hygiene**
> - Always use a **Kitool API key** created at [kitool.ai/keys](https://kitool.ai/keys) — **do not** enter raw OpenAI, Anthropic, or Google API keys.
> - **Never** paste your API key into an AI chat window or commit plaintext keys to Git (keep `.env` and local MCP configs out of version control).
> - Prefer your client's secret input prompts or shell environment variables instead of hardcoding keys in command arguments.

### Supported Clients at a Glance

| Client | Setup Method | Secure Key Handling |
| --- | --- | --- |
| **[VS Code](#vs-code-recommended--secure-secret-prompt)** | `.vscode/mcp.json` or User Settings | `${input:kitool_api_key}` (`password: true`) |
| **[Claude Code](#claude-code)** | `claude mcp add` or `.mcp.json` | Shell env `"${KITOOL_API_KEY}"` |
| **[OpenAI Codex CLI](#openai-codex-cli)** | `codex mcp add` or `~/.codex/config.toml` | `env_vars = ["KITOOL_API_KEY"]` |
| **[Gemini CLI](#gemini-cli)** | `gemini mcp add` or `~/.gemini/settings.json` | `"${KITOOL_API_KEY}"` |
| **[Cursor & Windsurf](#cursor--windsurf)** | `~/.cursor/mcp.json` / `~/.codeium/windsurf/mcp_config.json` | `"${env:KITOOL_API_KEY}"` |
| **[OpenCode](#opencode)** | `opencode mcp add` or `opencode.json` | `"{env:KITOOL_API_KEY}"` |
| **[Claude Desktop](#claude-desktop)** | `claude_desktop_config.json` (user-local) | User-local `env` block (no `${env:...}` expansion) |
| **[Cline / Roo Code & Others](#cline--roo-code--any-other-mcp-client)** | Stdio MCP settings UI (`Zed`, `Trae`, `Cherry Studio`, etc.) | Command `npx -y kitool-mcp-server` + optional `KITOOL_API_KEY` |
| **[Docker](#docker)** | `docker run -i --rm -e KITOOL_API_KEY ...` | Inherited from host shell env |

### VS Code (Recommended — Secure Secret Prompt)

Add to `.vscode/mcp.json` (or User Settings):

```json
{
  "servers": {
    "kitool": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "kitool-mcp-server"],
      "env": {
        "KITOOL_API_KEY": "${input:kitool_api_key}"
      }
    }
  },
  "inputs": [
    {
      "id": "kitool_api_key",
      "type": "promptString",
      "description": "Kitool API Key from https://kitool.ai/keys",
      "password": true
    }
  ]
}
```

### Claude Code

Zero-key model discovery and pricing:

```bash
claude mcp add kitool -- npx -y kitool-mcp-server
```

With your Kitool Aggregate Key exported in your shell environment (avoids saving plaintext keys in command history):

```bash
# Export KITOOL_API_KEY in your shell profile or session first, then reference it:
claude mcp add kitool -e KITOOL_API_KEY="${KITOOL_API_KEY}" -- npx -y kitool-mcp-server
```

### OpenAI Codex CLI

Zero-key setup via CLI:

```bash
codex mcp add kitool -- npx -y kitool-mcp-server
```

Or configure `~/.codex/config.toml` directly using `env_vars` so Codex forwards `KITOOL_API_KEY` from your shell environment without storing any secret in the file:

```toml
[mcp_servers.kitool]
command = "npx"
args = ["-y", "kitool-mcp-server"]
env_vars = ["KITOOL_API_KEY"]
```

Verify inside Codex with `/mcp` or `codex mcp list`.

### Gemini CLI

Zero-key setup via CLI:

```bash
gemini mcp add -- kitool npx -y kitool-mcp-server
```

Or add to `~/.gemini/settings.json` (global) or `.gemini/settings.json` (project). Gemini CLI expands `${KITOOL_API_KEY}` from your shell environment (omit `env` for zero-key usage):

```json
{
  "mcpServers": {
    "kitool": {
      "command": "npx",
      "args": ["-y", "kitool-mcp-server"],
      "env": {
        "KITOOL_API_KEY": "${KITOOL_API_KEY}"
      }
    }
  }
}
```

Verify inside Gemini CLI with `/mcp`.

### Cursor & Windsurf

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json`) for **Cursor**, or `~/.codeium/windsurf/mcp_config.json` (`%USERPROFILE%\.codeium\windsurf\mcp_config.json` on Windows) for **Windsurf**. Both clients natively expand `${env:KITOOL_API_KEY}` (omit `env` for zero-key usage):

```json
{
  "mcpServers": {
    "kitool": {
      "command": "npx",
      "args": ["-y", "kitool-mcp-server"],
      "env": {
        "KITOOL_API_KEY": "${env:KITOOL_API_KEY}"
      }
    }
  }
}
```

### OpenCode

Zero-key setup via CLI:

```bash
opencode mcp add kitool -- npx -y kitool-mcp-server
```

Or add to `~/.config/opencode/opencode.json` (global) or `opencode.json` (project). OpenCode uses `{env:KITOOL_API_KEY}` for safe environment variable interpolation:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "kitool": {
        "type": "local",
        "command": ["npx", "-y", "kitool-mcp-server"],
        "enabled": true,
        "environment": {
          "KITOOL_API_KEY": "{env:KITOOL_API_KEY}"
        }
      }
    }
  }
}
```

### Claude Desktop

Add to your **user-local** `claude_desktop_config.json` (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, or `%APPDATA%\Claude\claude_desktop_config.json` on Windows):

```json
{
  "mcpServers": {
    "kitool": {
      "command": "npx",
      "args": ["-y", "kitool-mcp-server"]
    }
  }
}
```

*(Claude Desktop does not expand `${env:...}` placeholders and does not inherit shell profiles when launched from the GUI. To enable authorized/chat tools in Claude Desktop, add an `"env": { "KITOOL_API_KEY": "<your-kitool-key>" }` block inside that user-local file only — never commit it to Git.)*

### Cline / Roo Code & Any Other MCP Client

For **Cline**, **Roo Code**, **Zed**, **Trae**, **Cherry Studio**, or any other standard stdio MCP client, configure a local stdio server with:

- **Command**: `npx`
- **Arguments**: `-y kitool-mcp-server`
- **Environment Variable** *(optional, required only for `list_available_models`, `ask_model`, `compare_answers`)*: `KITOOL_API_KEY`

### Docker

Pass `-e KITOOL_API_KEY` without a value so Docker inherits the key from your host environment instead of recording it in shell history:

```bash
docker build -t kitool-mcp-server .
docker run -i --rm -e KITOOL_API_KEY kitool-mcp-server
```

---

## Tools Reference

| Tool | Auth Required | Billable | Description |
| --- | --- | --- | --- |
| `list_models` | No | No | Browse and filter all models on the Kitool platform (`/api/v1/models`) by `provider`, `type` (`chat`/`image`/`video`), `capability`, `input_modality`, or `query`. Returns a Markdown table (default 30 rows, max 100) with min–max USD pricing across channel groups. |
| `list_available_models` | Yes | No | Query `GET /v1/models` with your active Kitool API key to list **only the models authorized for your key**, showing Aggregate Key channel groups in priority order, incomplete-catalog warnings (`aggregate_incomplete`), and pricing scoped to your authorized groups. |
| `get_model` | No | No | Inspect full specifications for a model: supported endpoints (`/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/v1beta`), min–max channel USD rates, official rate comparison, prompt-cache rates, dynamic time-of-day windows, and channel group IDs. |
| `compare_models` | No | No | Side-by-side comparison of 2–6 models on USD pricing, savings/delta vs. official rates, context/output limits, capabilities, optional channel `group` selection, and monthly USD spend estimation for token-billed chat models. |
| `ask_model` | Yes | Yes | Send a prompt to a Kitool chat model via `POST /v1/chat/completions`. Reports actual channel & routing (`X-Kitool-Group-ID` / `X-Kitool-Group-Attempts`), latency, token usage, and cost (actual API cost if returned, exact matched channel estimate, or fallback channel range). |
| `compare_answers` | Yes | Yes | Query 2–5 distinct Kitool chat models concurrently with the same prompt for side-by-side second opinions. Resolves model aliases before calling to prevent duplicate charges, isolates partial failures, and reports actual channel attribution and cost coverage. |

### Resources & Prompts

- **Resource `kitool://models`**: Live public JSON catalog mirrored from `https://kitool.ai/api/v1/models`.
- **Prompt `second-opinion`**: Guided workflow to cross-check architecture decisions, debugging hypotheses, or code reviews across multiple authorized models.
- **Prompt `pick-best-model`**: Guided workflow to pick the best primary and fallback model for your token volume and budget priority.

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `KITOOL_API_KEY` | For authorized & chat tools | — | **Recommended**: A single Kitool **Aggregate Key** from [kitool.ai/keys](https://kitool.ai/keys) covering all your selected providers with automatic priority and failover (also works with single-group keys). |
| `KITOOL_BASE_URL` | No | `https://kitool.ai` | HTTPS base URL for the Kitool API gateway (plain `http://` is permitted only for loopback dev hosts unless `KITOOL_ALLOW_INSECURE_HTTP=true`). |
| `KITOOL_OPENAI_API_KEY` | No | — | Optional per-provider override for OpenAI models. |
| `KITOOL_ANTHROPIC_API_KEY` | No | — | Optional per-provider override for Anthropic Claude models. |
| `KITOOL_GEMINI_API_KEY` | No | — | Optional per-provider override for Google Gemini models. |
| `KITOOL_GROK_API_KEY` | No | — | Optional per-provider override for xAI Grok models. |
| `KITOOL_DEEPSEEK_API_KEY` | No | — | Optional per-provider override for DeepSeek models. |
| `KITOOL_QWEN_API_KEY` | No | — | Optional per-provider override for Alibaba Qwen models. |
| `KITOOL_GLM_API_KEY` | No | — | Optional per-provider override for Zhipu GLM models. |
| `KITOOL_KIMI_API_KEY` | No | — | Optional per-provider override for Moonshot Kimi models. |
| `KITOOL_TIMEOUT_MS` | No | `60000` | End-to-end HTTP request + body-read timeout in milliseconds (1000–300000). |
| `KITOOL_CACHE_TTL_MS` | No | `300000` | In-memory cache TTL for `/api/v1/models` in milliseconds. |

> **Key Precedence Note**: Provider-specific keys (`KITOOL_<PROVIDER>_API_KEY`) take priority over `KITOOL_API_KEY` for that provider. If you migrate from older per-provider keys to a single **Kitool Aggregate Key**, unset any old `KITOOL_<PROVIDER>_API_KEY` variables so all requests route through your Aggregate Key's priority and failover policy.

---

## Example Prompts

- *"Show me which chat models are authorized on my Kitool key and their channel priority order."*
- *"List the top 5 reasoning chat models on Kitool sorted by highest savings compared to official pricing."*
- *"Compare the top OpenAI, Anthropic, and Gemini models on Kitool for 20,000 input tokens and 3,000 output tokens across 5,000 requests/month."*
- *"Use Kitool to ask GPT, Gemini, and DeepSeek in parallel to review this SQL migration for locking risks, then synthesize their disagreements."*

---

## Development & Local Testing

```bash
npm install
npm run build
npm test
npm run validate:manifests
npm run test:smoke          # Offline dual-era (2025 + 2026-07-28) stdio test
npm run test:smoke -- --live # Live catalog integration test against kitool.ai
npm run test:tarball        # Isolated npm pack + install + startup verification
```

Inspect interactively with the official MCP Inspector:

```bash
npm run inspect
```

---

## Roadmap

- **v0.1.x (Current)**: Public model discovery, per-key Aggregate authorization catalog (`list_available_models`), channel-aware pricing & monthly spend comparison, single-model query & parallel multi-model second opinions with actual channel attribution (`X-Kitool-Group-ID`), dual-era MCP stdio (`2025` + `2026-07-28 server/discover`), Docker & Official MCP Registry support.
- **Planned**: Hosted Streamable HTTP remote endpoint (`https://mcp.kitool.ai/mcp`) and multimodal creative tools (GPT Image & Wan 3 video generation).

---

## Links

- Website: [kitool.ai](https://kitool.ai)
- API Gateway Overview: [kitool.ai/products/api-gateway](https://kitool.ai/products/api-gateway)
- Live Model Plaza & Pricing: [kitool.ai/model-plaza](https://kitool.ai/model-plaza) · [kitool.ai/pricing](https://kitool.ai/pricing)
- API Keys (Aggregate & Group Keys): [kitool.ai/keys](https://kitool.ai/keys)
- Documentation & Quickstarts: [kitool.ai/docs](https://kitool.ai/docs)
- Kitool Desktop (one-click CLI & MCP setup): [kitool.ai/download](https://kitool.ai/download)
- Official MCP Registry: [`io.github.Kitool-Inc/kitool-mcp-server`](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Kitool-Inc%2Fkitool-mcp-server/versions/latest)
- Glama MCP Directory: [glama.ai/mcp/servers/Kitool-Inc/kitool-mcp-server](https://glama.ai/mcp/servers/Kitool-Inc/kitool-mcp-server)

## License

[MIT](./LICENSE) © Kitool, Inc.
