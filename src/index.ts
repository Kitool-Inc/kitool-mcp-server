#!/usr/bin/env node
import { startStdioServer } from "./transports/stdio.js";
import { getPackageVersion } from "./version.js";

function printHelp(): void {
  const version = getPackageVersion();
  console.error(
    [
      `kitool-mcp-server v${version}`,
      "",
      "Official Model Context Protocol (MCP) server for Kitool (https://kitool.ai).",
      "",
      "Usage:",
      "  kitool-mcp-server [--transport stdio] [--version] [--help]",
      "",
      "Environment variables:",
      "  KITOOL_BASE_URL              Kitool API base URL (default: https://kitool.ai)",
      "  KITOOL_API_KEY               Default Kitool API key (optional for model discovery)",
      "  KITOOL_OPENAI_API_KEY        Optional provider-specific key override for OpenAI models",
      "  KITOOL_ANTHROPIC_API_KEY     Optional provider-specific key override for Anthropic models",
      "  KITOOL_GEMINI_API_KEY        Optional provider-specific key override for Gemini models",
      "  KITOOL_GROK_API_KEY          Optional provider-specific key override for Grok models",
      "  KITOOL_DEEPSEEK_API_KEY      Optional provider-specific key override for DeepSeek models",
      "  KITOOL_QWEN_API_KEY          Optional provider-specific key override for Qwen models",
      "  KITOOL_GLM_API_KEY           Optional provider-specific key override for GLM models",
      "  KITOOL_KIMI_API_KEY          Optional provider-specific key override for Kimi models",
      "  KITOOL_TIMEOUT_MS            Request timeout in ms (default: 60000)",
      "  KITOOL_CACHE_TTL_MS          Model catalog cache TTL in ms (default: 300000)",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    return;
  }

  if (args.includes("--version") || args.includes("-v")) {
    console.log(getPackageVersion());
    return;
  }

  const transportIdx = args.findIndex((a) => a === "--transport");
  const transportArg =
    transportIdx >= 0 ? args[transportIdx + 1] : process.env.KITOOL_TRANSPORT;
  const transport = (transportArg ?? "stdio").trim().toLowerCase();

  if (transport !== "stdio") {
    console.error(
      `Unsupported transport "${transport}". Current release supports "stdio" (Streamable HTTP remote hosting is planned for a future release).`,
    );
    process.exit(1);
  }

  await startStdioServer();
}

main().catch((error) => {
  console.error(
    `[kitool-mcp-server] Fatal startup error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
  );
  process.exit(1);
});
