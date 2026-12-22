import {
  CreateKitoolMcpServerOptions,
  KitoolMcpServerBundle,
  createKitoolMcpServer,
} from "../server.js";

/**
 * Placeholder factory reserved for a future hosted Streamable HTTP MCP endpoint
 * (for example, https://mcp.kitool.ai/mcp).
 *
 * Keeping the core MCP tool/resource/prompt registration isolated in
 * `createKitoolMcpServer()` allows mounting a Web Standard or Node Streamable HTTP
 * transport without duplicating business logic.
 */
export interface StreamableHttpMountOptions extends CreateKitoolMcpServerOptions {
  /** HTTP listen port when running a standalone remote server. */
  port?: number;
  /** Endpoint path for Streamable HTTP requests (recommended: "/mcp"). */
  path?: string;
}

export function createStatelessServerFactory(
  baseOptions: CreateKitoolMcpServerOptions = {},
): (requestOverrides?: CreateKitoolMcpServerOptions) => KitoolMcpServerBundle {
  return (requestOverrides = {}) =>
    createKitoolMcpServer({
      ...baseOptions,
      ...requestOverrides,
      config: {
        ...baseOptions.config,
        ...requestOverrides.config,
      },
    });
}
