import { spawn } from "node:child_process";
import readline from "node:readline";

const args = process.argv.slice(2);
const liveMode = args.includes("--live");

function getFlagValue(flag) {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

const customCommand = getFlagValue("--command");
const customArgsRaw = getFlagValue("--args");
const spawnCmd = customCommand ?? process.execPath;
const spawnArgs = customArgsRaw ? customArgsRaw.split(",") : ["dist/index.js"];

function buildSanitizedEnv() {
  const env = { ...process.env };
  // Strip default key and ALL provider-specific keys so offline smoke tests
  // never accidentally send real credentials or incur charges.
  for (const key of Object.keys(env)) {
    if (key === "KITOOL_API_KEY" || /^KITOOL_[A-Z0-9_]+_API_KEY$/i.test(key)) {
      delete env[key];
    }
  }
  if (!liveMode && !customCommand) {
    // Point to an unreachable loopback endpoint in offline mode to prove zero external network I/O.
    env.KITOOL_BASE_URL = "http://127.0.0.1:1";
  }
  return env;
}

function createStdioSession() {
  const child = spawn(spawnCmd, spawnArgs, {
    stdio: ["pipe", "pipe", "pipe"],
    env: buildSanitizedEnv(),
  });

  const stderrLines = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderrLines.push(chunk);
  });

  const rl = readline.createInterface({ input: child.stdout });
  const pending = new Map();

  rl.on("line", (line) => {
    if (!line.trim()) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      console.error(`FATAL: Non-JSON output detected on stdout: ${line}`);
      child.kill();
      process.exit(1);
    }

    if (parsed.id !== undefined && pending.has(parsed.id)) {
      const { resolve } = pending.get(parsed.id);
      pending.delete(parsed.id);
      resolve(parsed);
    }
  });

  let nextId = 1;
  function sendRequest(method, params = {}) {
    const id = nextId++;
    const payload = { jsonrpc: "2.0", id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for response to ${method} (id=${id})`));
      }, 15_000);

      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });

      child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  function sendNotification(method, params = {}) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  function close() {
    rl.close();
    child.kill();
  }

  return { sendRequest, sendNotification, close, stderrLines };
}

async function testLegacyEra() {
  const session = createStdioSession();
  try {
    const initRes = await session.sendRequest("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "kitool-smoke-legacy", version: "0.1.0" },
    });
    if (initRes.error) {
      throw new Error(`2025 initialize failed: ${JSON.stringify(initRes.error)}`);
    }

    session.sendNotification("notifications/initialized");

    const toolsRes = await session.sendRequest("tools/list");
    if (toolsRes.error) {
      throw new Error(`tools/list failed: ${JSON.stringify(toolsRes.error)}`);
    }
    const tools = toolsRes.result?.tools ?? [];
    const toolMap = new Map(tools.map((t) => [t.name, t]));
    const expectedTools = [
      "list_models",
      "list_available_models",
      "get_model",
      "compare_models",
      "ask_model",
      "compare_answers",
    ];
    for (const name of expectedTools) {
      if (!toolMap.has(name)) {
        throw new Error(`Expected tool "${name}" missing from tools/list.`);
      }
    }

    // Verify tool annotations reflect billable vs read-only semantics
    for (const roTool of [
      "list_models",
      "list_available_models",
      "get_model",
      "compare_models",
    ]) {
      if (toolMap.get(roTool)?.annotations?.readOnlyHint !== true) {
        throw new Error(`Expected ${roTool} annotations.readOnlyHint to be true`);
      }
    }
    for (const billableTool of ["ask_model", "compare_answers"]) {
      if (toolMap.get(billableTool)?.annotations?.readOnlyHint !== false) {
        throw new Error(`Expected ${billableTool} annotations.readOnlyHint to be false`);
      }
    }

    const resourcesRes = await session.sendRequest("resources/list");
    const promptsRes = await session.sendRequest("prompts/list");

    console.log(
      `2025-era Handshake OK | server=${initRes.result?.serverInfo?.name}@${initRes.result?.serverInfo?.version} | tools=${tools.length} | resources=${resourcesRes.result?.resources?.length ?? 0} | prompts=${promptsRes.result?.prompts?.length ?? 0}`,
    );

    // Offline zero-key fast-fail guards (must complete immediately without hitting network)
    const t0 = Date.now();
    const missingAskRes = await session.sendRequest("tools/call", {
      name: "ask_model",
      arguments: { model: "any-chat-model", prompt: "ping" },
    });
    const missingAvailRes = await session.sendRequest("tools/call", {
      name: "list_available_models",
      arguments: {},
    });
    const elapsed = Date.now() - t0;
    if (!missingAskRes.result?.isError || !missingAvailRes.result?.isError) {
      throw new Error(
        "Expected ask_model and list_available_models without API key to return isError=true",
      );
    }
    console.log(
      `Zero-key offline guard OK | ask_model + list_available_models failed fast in ${elapsed}ms without network`,
    );

    if (liveMode) {
      // Dynamically read live catalog to pick current active models & multi-group channel
      const liveResource = await session.sendRequest("resources/read", {
        uri: "kitool://models",
      });
      const rawCatalogText = liveResource.result?.contents?.[0]?.text;
      if (liveResource.error || !rawCatalogText) {
        throw new Error(`Live resources/read failed: ${JSON.stringify(liveResource)}`);
      }
      const liveCatalog = JSON.parse(rawCatalogText);
      const activeChatModels = (liveCatalog.data ?? []).filter(
        (m) => m.type === "chat" && m.metadata?.status !== "deprecated",
      );
      if (activeChatModels.length < 2) {
        throw new Error("Expected at least 2 active chat models in live catalog");
      }

      const multiGroupModel = activeChatModels.find(
        (m) => Array.isArray(m.groups) && m.groups.length >= 2,
      );
      const sampleIds = [
        ...(multiGroupModel ? [multiGroupModel.id] : []),
        ...activeChatModels
          .filter((m) => m.id !== multiGroupModel?.id)
          .slice(0, 2)
          .map((m) => m.id),
      ].slice(0, 3);

      const liveList = await session.sendRequest("tools/call", {
        name: "list_models",
        arguments: { type: "chat", sort_by: "savings_percent", limit: 5 },
      });
      if (liveList.error || liveList.result?.isError) {
        throw new Error(`Live list_models failed: ${JSON.stringify(liveList)}`);
      }
      const preview = liveList.result?.content?.[0]?.text ?? "";
      if (!preview.includes("Kitool AI Models")) {
        throw new Error(`Unexpected live list_models output: ${preview.slice(0, 200)}`);
      }

      const liveGet = await session.sendRequest("tools/call", {
        name: "get_model",
        arguments: { model: sampleIds[0] },
      });
      if (liveGet.error || liveGet.result?.isError) {
        throw new Error(`Live get_model failed: ${JSON.stringify(liveGet)}`);
      }

      const liveCompare = await session.sendRequest("tools/call", {
        name: "compare_models",
        arguments: {
          models: sampleIds,
          estimated_input_tokens: 20000,
          estimated_output_tokens: 3000,
          requests_per_month: 1000,
        },
      });
      if (liveCompare.error || liveCompare.result?.isError) {
        throw new Error(`Live compare_models failed: ${JSON.stringify(liveCompare)}`);
      }
      const compareText = liveCompare.result?.content?.[0]?.text ?? "";
      if (!compareText.includes("Estimated Spend")) {
        throw new Error(`compare_models missing cost table: ${compareText.slice(0, 300)}`);
      }

      if (multiGroupModel) {
        const targetGroup = multiGroupModel.groups[multiGroupModel.groups.length - 1];
        const liveCompareGroup = await session.sendRequest("tools/call", {
          name: "compare_models",
          arguments: {
            models: sampleIds.slice(0, 2),
            group: String(targetGroup.id),
            estimated_input_tokens: 20000,
            estimated_output_tokens: 3000,
            requests_per_month: 1000,
          },
        });
        if (liveCompareGroup.error || liveCompareGroup.result?.isError) {
          throw new Error(
            `Live group compare_models failed: ${JSON.stringify(liveCompareGroup)}`,
          );
        }
        const groupText = liveCompareGroup.result?.content?.[0]?.text ?? "";
        if (!groupText.includes(targetGroup.name)) {
          throw new Error(
            `compare_models group selection missing "${targetGroup.name}": ${groupText.slice(0, 300)}`,
          );
        }
      }

      const livePrompt = await session.sendRequest("prompts/get", {
        name: "second-opinion",
        arguments: { topic: "Test prompt" },
      });
      if (livePrompt.error || !livePrompt.result?.messages?.length) {
        throw new Error(`Live prompts/get failed: ${JSON.stringify(livePrompt)}`);
      }

      console.log(
        `Live API check OK | dynamically tested [${sampleIds.join(", ")}] across list_models, get_model, compare_models (range + group), resource & prompt`,
      );
    }
  } catch (err) {
    if (session.stderrLines.length > 0) {
      console.error("Server stderr (2025-era):\n" + session.stderrLines.join(""));
    }
    throw err;
  } finally {
    session.close();
  }
}

async function testModern2026Era() {
  const session = createStdioSession();
  const modernMeta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": {
      name: "kitool-smoke-modern",
      version: "0.1.0",
    },
    "io.modelcontextprotocol/clientCapabilities": {},
  };

  try {
    const discoverRes = await session.sendRequest("server/discover", {
      _meta: modernMeta,
    });
    if (discoverRes.error) {
      throw new Error(
        `2026-07-28 server/discover failed: ${JSON.stringify(discoverRes.error)}`,
      );
    }

    const supported = discoverRes.result?.supportedVersions ?? [];
    if (!supported.includes("2026-07-28")) {
      throw new Error(
        `server/discover did not advertise 2026-07-28: ${JSON.stringify(discoverRes.result)}`,
      );
    }

    const toolsRes = await session.sendRequest("tools/list", {
      _meta: modernMeta,
    });
    if (toolsRes.error) {
      throw new Error(
        `2026-07-28 tools/list failed: ${JSON.stringify(toolsRes.error)}`,
      );
    }
    const toolCount = toolsRes.result?.tools?.length ?? 0;
    if (toolCount < 6) {
      throw new Error(`Expected >= 6 tools on 2026-07-28, got ${toolCount}`);
    }

    console.log(
      `2026-07-28 Discover OK | supportedVersions=${supported.join(",")} | tools=${toolCount}`,
    );
  } catch (err) {
    if (session.stderrLines.length > 0) {
      console.error("Server stderr (2026-07-28):\n" + session.stderrLines.join(""));
    }
    throw err;
  } finally {
    session.close();
  }
}

Promise.resolve()
  .then(() => testLegacyEra())
  .then(() => testModern2026Era())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Smoke test failed:", err);
    process.exit(1);
  });
