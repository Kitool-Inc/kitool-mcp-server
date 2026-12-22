import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { describe, expect, it, vi } from "vitest";
import { createKitoolMcpServer } from "../src/server.js";
import { KitoolModelsResponse } from "../src/types.js";

const MOCK_CATALOG: KitoolModelsResponse = {
  object: "list",
  provider: "kitool",
  base_url: "https://kitool.ai",
  updated_at: "2026-12-22T04:57:23Z",
  data: [
    {
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      provider: "openai",
      owned_by: "openai",
      type: "chat",
      canonical_id: "openai/gpt-6.3-astra",
      endpoints: [{ protocol: "openai-chat", path: "/v1/chat/completions" }],
      context_length: 1_050_000,
      max_output_tokens: 128_000,
      capabilities: {
        tool_call: true,
        reasoning: true,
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
        input: 0.36,
        output: 1.8,
        official_input: 8,
        official_output: 40,
        savings_percent: 95.5,
      },
      groups: [
        {
          id: 59,
          name: "Codex - 特惠",
          platform: "openai",
          rate_multiplier: 0.3,
          pricing: { input: 0.36, output: 1.8 },
        },
        {
          id: 31,
          name: "Codex Pro - No Limit",
          platform: "openai",
          rate_multiplier: 0.8,
          pricing: { input: 0.96, output: 4.8 },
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
      endpoints: [{ protocol: "openai-chat", path: "/v1/chat/completions" }],
      context_length: 1_048_576,
      max_output_tokens: 65_536,
      capabilities: {
        tool_call: true,
        reasoning: true,
        structured_output: true,
      },
      metadata: {
        family: "gemini",
        release_date: "2026-11-18",
        open_weights: false,
      },
      pricing: {
        billing_mode: "token",
        currency: "USD",
        unit: "per_million_tokens",
        input: 0.4511278195,
        output: 2.255639098,
        official_input: 3,
        official_output: 15,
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
  ],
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

function createJsonRpcPeer(
  options: Parameters<typeof createKitoolMcpServer>[0],
) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(
    () => createKitoolMcpServer(options).server,
    { transport: serverTransport },
  );

  const pending = new Map<number, (msg: Record<string, unknown>) => void>();
  clientTransport.onmessage = (msg) => {
    const rec = msg as unknown as Record<string, unknown>;
    if (typeof rec.id === "number" && pending.has(rec.id)) {
      const resolve = pending.get(rec.id)!;
      pending.delete(rec.id);
      resolve(rec);
    }
  };
  void clientTransport.start();

  let nextId = 1;
  function send(method: string, params: Record<string, unknown> = {}) {
    const id = nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      void clientTransport.send({
        jsonrpc: "2.0",
        id,
        method,
        params,
      });
    });
  }

  function notify(method: string, params: Record<string, unknown> = {}) {
    void clientTransport.send({ jsonrpc: "2.0", method, params });
  }

  async function close() {
    await clientTransport.close();
    await handle.close();
  }

  return { send, notify, close };
}

describe("MCP protocol & tool-layer integration", () => {
  it("supports 2026-07-28 server/discover and exposes all 6 tools with accurate annotations", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(makeJsonResponse(MOCK_CATALOG));
    const peer = createJsonRpcPeer({
      fetchImpl: fetchMock,
      config: { apiKey: "", providerApiKeys: {} },
    });

    const modernMeta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "vitest", version: "1.0.0" },
      "io.modelcontextprotocol/clientCapabilities": {},
    };

    try {
      const discover = await peer.send("server/discover", { _meta: modernMeta });
      expect(discover.error).toBeUndefined();
      const result = discover.result as { supportedVersions?: string[] };
      expect(result.supportedVersions).toContain("2026-07-28");

      const toolsRes = await peer.send("tools/list", { _meta: modernMeta });
      const tools = (
        toolsRes.result as {
          tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>;
        }
      ).tools;
      expect(tools).toHaveLength(6);
      const byName = new Map(tools.map((t) => [t.name, t]));
      expect(byName.get("list_models")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("list_available_models")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("ask_model")?.annotations?.readOnlyHint).toBe(false);
      expect(byName.get("compare_answers")?.annotations?.readOnlyHint).toBe(false);
    } finally {
      await peer.close();
    }
  });

  it("renders list_available_models with aggregate group priority, scoped pricing, and incomplete warnings", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/models")) {
        return makeJsonResponse(MOCK_CATALOG);
      }
      if (url.endsWith("/v1/models")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "gemini-4-neon",
              object: "model",
              owned_by: "google",
              aggregate_groups: [{ id: 61, name: "Gemini - Official" }],
            },
          ],
          aggregate_incomplete: true,
          aggregate_incomplete_group_ids: [59],
        });
      }
      return makeJsonResponse({}, 404);
    });

    const peer = createJsonRpcPeer({
      fetchImpl: fetchMock,
      config: { apiKey: "sk-aggregate-demo" },
    });

    try {
      await peer.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peer.notify("notifications/initialized");

      const res = await peer.send("tools/call", {
        name: "list_available_models",
        arguments: {},
      });
      const result = res.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBeFalsy();
      const text = result.content[0]!.text;
      expect(text).toContain("Aggregate Key");
      expect(text).toContain("Incomplete Aggregate Catalog");
      expect(text).toContain("#59");
      expect(text).toContain("Gemini - Official (#61)");
      // Scoped pricing AND savings must reflect authorized group #61 ($2.4812, 17.3% saved), NOT platform 85%
      expect(text).toContain("$2.4812");
      expect(text).toContain("17.3% saved");
      expect(text).not.toContain("85%");
      expect(text).not.toContain("$0.4511");
    } finally {
      await peer.close();
    }
  });

  it("handles unmatched aggregate group pricing, single-group ref labels, public catalog 503 degradation, and mixed-key notice in list_available_models", async () => {
    // 1. Public catalog 503 while /v1/models succeeds + mixed provider key override notice
    const outageFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/models")) {
        return makeJsonResponse({ error: "service unavailable" }, 503);
      }
      if (url.endsWith("/v1/models")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "gemini-4-neon",
              object: "model",
              owned_by: "google",
              aggregate_groups: [{ id: 61, name: "Gemini - Official" }],
            },
          ],
        });
      }
      return makeJsonResponse({}, 404);
    });

    const peerOutage = createJsonRpcPeer({
      fetchImpl: outageFetch,
      config: {
        apiKey: "sk-aggregate-default",
        providerApiKeys: { gemini: "sk-gemini-override" },
      },
    });

    try {
      await peerOutage.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peerOutage.notify("notifications/initialized");

      const res = await peerOutage.send("tools/call", {
        name: "list_available_models",
        arguments: { type: "chat" },
      });
      const result = res.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBeFalsy();
      const text = result.content[0]!.text;
      // Must NOT return 0 matched when public catalog is down
      expect(text).toContain("gemini-4-neon");
      expect(text).toContain("Public Catalog Metadata Unavailable");
      expect(text).toContain("Key Precedence Notice");
      expect(text).toContain("KITOOL_GEMINI_API_KEY");
    } finally {
      await peerOutage.close();
    }

    // 2. Unmatched aggregate group ID + group ID present with missing pricing + single-group multi-tier transparency
    const catalogWithUnpricedGroup: KitoolModelsResponse = {
      ...MOCK_CATALOG,
      data: MOCK_CATALOG.data.map((m) =>
        m.id === "gemini-4-neon"
          ? {
              ...m,
              groups: [
                ...(m.groups ?? []),
                { id: 62, name: "Gemini - Unpriced Tier", platform: "gemini" },
              ],
            }
          : m,
      ),
    };

    const pricingEdgeFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/models")) {
        return makeJsonResponse(catalogWithUnpricedGroup);
      }
      if (url.endsWith("/v1/models")) {
        return makeJsonResponse({
          object: "list",
          data: [
            {
              id: "gemini-4-neon",
              object: "model",
              owned_by: "google",
              aggregate_groups: [{ id: 62, name: "Gemini - Unpriced Tier" }],
            },
            {
              id: "gpt-6.3-astra",
              object: "model",
              owned_by: "openai",
            },
          ],
        });
      }
      return makeJsonResponse({}, 404);
    });

    const peerEdge = createJsonRpcPeer({
      fetchImpl: pricingEdgeFetch,
      config: { apiKey: "sk-aggregate-default" },
    });

    try {
      await peerEdge.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peerEdge.notify("notifications/initialized");

      const res = await peerEdge.send("tools/call", {
        name: "list_available_models",
        arguments: {},
      });
      const text = (res.result as { content: Array<{ text: string }> }).content[0]!.text;
      // Matched group #62 lacks group.pricing -> must report Channel pricing unavailable, never masquerade platform lowest price
      expect(text).toContain("Gemini - Unpriced Tier (#62)");
      expect(text).toContain("Channel pricing unavailable (platform ref:");
      expect(text).toContain("Platform ref (assigned group unknown):");
    } finally {
      await peerEdge.close();
    }
  });

  it("surfaces actual channel, failover routing, exact cost, and redacts secrets in HTTP 200 ask_model responses", async () => {
    const secret = "sk-agg-success-echo-999";
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(MOCK_CATALOG);
      }
      return makeJsonResponse(
        {
          model: "gemini-4-neon",
          choices: [
            {
              message: {
                content: `\`\`\`ts\nconst safe = "${secret}";\n\`\`\``,
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 2000, completion_tokens: 800 },
        },
        200,
        {
          "X-Kitool-Group-ID": "61",
          "X-Kitool-Group-Attempts": "47,61",
        },
      );
    });

    const peer = createJsonRpcPeer({
      fetchImpl: fetchMock,
      config: { apiKey: secret },
    });

    try {
      await peer.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peer.notify("notifications/initialized");

      const res = await peer.send("tools/call", {
        name: "ask_model",
        arguments: { model: "gemini-4-neon", prompt: "review" },
      });
      const result = res.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBeFalsy();
      const text = result.content[0]!.text;
      expect(text).toContain("Channel: Gemini - Official (#61)");
      expect(text).toContain("Routing: Failover (Gemini (#47) → Gemini - Official (#61))");
      expect(text).toContain("$0.0149");
      expect(text).toContain('```ts\nconst safe = "[REDACTED]";\n```');
      expect(text).not.toContain(secret);
    } finally {
      await peer.close();
    }
  });

  it("rejects canonical-ID model aliases as duplicates before billing, reports partial cost coverage, and catches empty messages", async () => {
    const secret = "sk-mcp-tool-layer-secret-777";
    const chatCalls: string[] = [];

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(MOCK_CATALOG);
      }
      const reqBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      chatCalls.push(reqBody.model ?? "");

      if (reqBody.model === "gpt-6.3-astra") {
        return makeJsonResponse(
          {
            model: "gpt-6.3-astra",
            choices: [
              {
                message: { content: `GPT valid answer (echo ${secret})` },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 500 },
          },
          200,
          { "X-Kitool-Group-ID": "59", "X-Kitool-Group-Attempts": "59" },
        );
      }
      if (reqBody.model === "gemini-4-neon") {
        // Succeeds WITHOUT usage -> triggers partial cost coverage reporting
        return makeJsonResponse(
          {
            model: "gemini-4-neon",
            choices: [{ message: { content: "Gemini answer without usage" }, finish_reason: "stop" }],
          },
          200,
          { "X-Kitool-Group-ID": "47", "X-Kitool-Group-Attempts": "47" },
        );
      }
      // Empty message object -> must fail validation and NOT be counted as OK
      return makeJsonResponse({ choices: [{ message: {} }] }, 200);
    });

    const peer = createJsonRpcPeer({
      fetchImpl: fetchMock,
      config: { apiKey: secret },
    });

    try {
      await peer.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peer.notify("notifications/initialized");

      // 1. Canonical ID alias duplicate rejected BEFORE any chat POST
      const aliasDupRes = await peer.send("tools/call", {
        name: "compare_answers",
        arguments: {
          models: ["gpt-6.3-astra", "openai/gpt-6.3-astra"],
          prompt: "hello",
        },
      });
      const aliasDup = aliasDupRes.result as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(aliasDup.isError).toBe(true);
      expect(aliasDup.content[0]!.text).toContain("Duplicate models");
      expect(chatCalls).toHaveLength(0);

      // 2. Partial cost coverage + channel column + success redaction
      const coverageRes = await peer.send("tools/call", {
        name: "compare_answers",
        arguments: {
          models: ["gpt-6.3-astra", "gemini-4-neon"],
          prompt: "hello",
        },
      });
      const coverage = coverageRes.result as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(coverage.isError).toBe(false);
      const covText = coverage.content[0]!.text;
      expect(covText).toContain("Codex - 特惠 (#59)");
      expect(covText).toContain("Gemini (#47)");
      expect(covText).toContain("Known Cost:");
      expect(covText).toContain("cost coverage: 1/2 succeeded models");
      expect(covText).not.toContain(secret);

      // 3. Empty message `{ choices: [{ message: {} }] }` on a verified catalog model is treated as error
      let emptyMode = false;
      const peerEmpty = createJsonRpcPeer({
        fetchImpl: vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
          if (String(input).endsWith("/api/v1/models")) {
            return makeJsonResponse(MOCK_CATALOG);
          }
          const reqBody = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
          if (reqBody.model === "gpt-6.3-astra") {
            return makeJsonResponse({
              model: "gpt-6.3-astra",
              choices: [{ message: { content: "Valid answer" }, finish_reason: "stop" }],
              usage: { prompt_tokens: 100, completion_tokens: 50 },
            });
          }
          emptyMode = true;
          return makeJsonResponse({ choices: [{ message: {} }] }, 200);
        }),
        config: { apiKey: secret },
      });

      try {
        await peerEmpty.send("initialize", {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        });
        peerEmpty.notify("notifications/initialized");

        const emptyMsgRes = await peerEmpty.send("tools/call", {
          name: "compare_answers",
          arguments: {
            models: ["gpt-6.3-astra", "gemini-4-neon"],
            prompt: "hello",
          },
        });
        const emptyMsg = emptyMsgRes.result as {
          isError?: boolean;
          content: Array<{ text: string }>;
        };
        expect(emptyMode).toBe(true);
        expect(emptyMsg.isError).toBe(false);
        expect(emptyMsg.content[0]!.text).toContain("Succeeded**: 1/2");
        expect(emptyMsg.content[0]!.text).toContain("gemini-4-neon (Error)");
      } finally {
        await peerEmpty.close();
      }
    } finally {
      await peer.close();
    }
  });

  it("fails closed in compare_answers on HTTP 200 empty catalog or malformed/uncatalogued model aliases with 0 chat POSTs", async () => {
    let chatPosts = 0;

    // Case A: HTTP 200 empty catalog `{ data: [] }`
    const emptyCatalogPeer = createJsonRpcPeer({
      fetchImpl: vi.fn<typeof fetch>().mockImplementation(async (input) => {
        if (String(input).endsWith("/api/v1/models")) {
          return makeJsonResponse({ object: "list", data: [] });
        }
        chatPosts += 1;
        return makeJsonResponse({});
      }),
      config: { apiKey: "sk-agg-key" },
    });

    try {
      await emptyCatalogPeer.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      emptyCatalogPeer.notify("notifications/initialized");

      const res = await emptyCatalogPeer.send("tools/call", {
        name: "compare_answers",
        arguments: {
          models: ["gemini-4-neon", "google/gemini-4-neon"],
          prompt: "hello",
        },
      });
      const result = res.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("empty catalog");
      expect(chatPosts).toBe(0);
    } finally {
      await emptyCatalogPeer.close();
    }

    // Case B: Target model was malformed & skipped by Zod -> unresolved alias rejected with 0 chat POSTs
    const partialCatalogPeer = createJsonRpcPeer({
      fetchImpl: vi.fn<typeof fetch>().mockImplementation(async (input) => {
        if (String(input).endsWith("/api/v1/models")) {
          return makeJsonResponse({
            ...MOCK_CATALOG,
            data: [MOCK_CATALOG.data[0], { broken_gemini_entry: true }],
          });
        }
        chatPosts += 1;
        return makeJsonResponse({});
      }),
      config: { apiKey: "sk-agg-key" },
    });

    try {
      await partialCatalogPeer.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      partialCatalogPeer.notify("notifications/initialized");

      const res = await partialCatalogPeer.send("tools/call", {
        name: "compare_answers",
        arguments: {
          models: ["gemini-4-neon", "google/gemini-4-neon"],
          prompt: "hello",
        },
      });
      const result = res.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain("uncatalogued model(s)");
      expect(chatPosts).toBe(0);
    } finally {
      await partialCatalogPeer.close();
    }
  });

  it("fails closed in compare_answers when /api/v1/models returns 503, handles 47:unavailable + total-only usage, and strips custom base URL paths", async () => {
    // 1. Transient catalog 503 on compare_answers -> 0 billable chat POSTs
    let catalogCalls = 0;
    let chatCalls = 0;
    const flakyFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        catalogCalls += 1;
        if (catalogCalls === 1) {
          return makeJsonResponse({ error: "temporary 503" }, 503);
        }
        return makeJsonResponse(MOCK_CATALOG);
      }
      chatCalls += 1;
      return makeJsonResponse({
        choices: [{ message: { content: "should not run" }, finish_reason: "stop" }],
      });
    });

    const peerFlaky = createJsonRpcPeer({
      fetchImpl: flakyFetch,
      config: {
        baseUrl: "https://proxy.example.com/secret-proxy-token",
        apiKey: "sk-agg-key",
      },
    });

    try {
      await peerFlaky.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peerFlaky.notify("notifications/initialized");

      const cmpRes = await peerFlaky.send("tools/call", {
        name: "compare_answers",
        arguments: {
          models: ["gemini-4-neon", "google/gemini-4-neon"],
          prompt: "hello",
        },
      });
      const cmp = cmpRes.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(cmp.isError).toBe(true);
      expect(cmp.content[0]!.text).toContain("temporarily unavailable");
      expect(cmp.content[0]!.text).not.toContain("secret-proxy-token");
      expect(chatCalls).toBe(0);

      // Second call (catalog now healthy): verify list_models strips custom base URL path too
      const listRes = await peerFlaky.send("tools/call", {
        name: "list_models",
        arguments: {},
      });
      const listText = (listRes.result as { content: Array<{ text: string }> }).content[0]!.text;
      expect(listText).toContain("https://proxy.example.com/api/v1/models");
      expect(listText).not.toContain("secret-proxy-token");
    } finally {
      await peerFlaky.close();
    }

    // 2. ask_model with 47:unavailable,61 and total_tokens-only usage -> no $0.00
    const unavailFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/models")) {
        return makeJsonResponse(MOCK_CATALOG);
      }
      return makeJsonResponse(
        {
          model: "gemini-4-neon",
          choices: [{ message: { content: "OK after skip" }, finish_reason: "stop" }],
          usage: { total_tokens: 1000 },
        },
        200,
        {
          "X-Kitool-Group-ID": "61",
          "X-Kitool-Group-Attempts": "47:unavailable,61",
        },
      );
    });

    const peerUnavail = createJsonRpcPeer({
      fetchImpl: unavailFetch,
      config: { apiKey: "sk-agg-key" },
    });

    try {
      await peerUnavail.send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      peerUnavail.notify("notifications/initialized");

      const askRes = await peerUnavail.send("tools/call", {
        name: "ask_model",
        arguments: { model: "gemini-4-neon", prompt: "hi" },
      });
      const text = (askRes.result as { content: Array<{ text: string }> }).content[0]!.text;
      expect(text).toContain("Routing: Skipped unavailable (Gemini (#47) [unavailable] → Gemini - Official (#61))");
      expect(text).toContain("Total tokens: 1000 (in/out breakdown unavailable)");
      expect(text).toContain("Est. Cost: N/A");
      expect(text).not.toContain("$0.00");
    } finally {
      await peerUnavail.close();
    }
  });
});
