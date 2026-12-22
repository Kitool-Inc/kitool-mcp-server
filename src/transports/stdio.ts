import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { KitoolClient } from "../client.js";
import { loadConfig, sanitizeUrlForLog } from "../config.js";
import {
  CreateKitoolMcpServerOptions,
  createKitoolMcpServer,
} from "../server.js";
import { getPackageVersion } from "../version.js";

export async function startStdioServer(
  options: CreateKitoolMcpServerOptions = {},
): Promise<void> {
  // Validate config eagerly at startup (e.g., HTTPS base URL check) and share one client cache.
  const config = loadConfig(process.env, options.config);
  const sharedClient =
    options.client ??
    new KitoolClient({
      ...options,
      config,
    });

  // serveStdio natively serves both 2025-era `initialize` handshakes and
  // 2026-07-28 `server/discover` + per-request envelope clients.
  const handle = serveStdio(
    () => createKitoolMcpServer({ ...options, client: sharedClient }).server,
    {
      onerror: (error) => {
        console.error(
          `[kitool-mcp-server] Transport error: ${sharedClient.sanitizeText(error.message, 240)}`,
        );
      },
    },
  );

  const shutdown = async () => {
    try {
      await handle.close();
    } catch {
      // Ignore close errors during shutdown
    }
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  // IMPORTANT: Never write to stdout in stdio transport mode; stdout is reserved for JSON-RPC frames.
  console.error(
    `[kitool-mcp-server v${getPackageVersion()}] Running on stdio (base URL: ${sanitizeUrlForLog(config.baseUrl)})`,
  );
}
