import { describe, expect, test, beforeAll, afterAll, afterEach } from "bun:test";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { createHttpServer, type HttpServerInstance } from "./http-transport";

const TEST_PORT = 28999;
const TEST_HOST = "127.0.0.1";
const TEST_API_KEY = "test-api-key-12345";
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

describe("HTTP Transport", () => {
  let serverInstance: HttpServerInstance | null = null;
  let mcpServer: Server;

  beforeAll(() => {
    mcpServer = new Server(
      { name: "test-server", version: "1.0.0" },
      { capabilities: { tools: {}, prompts: {} } },
    );
  });

  afterEach(async () => {
    if (serverInstance) {
      await serverInstance.stop();
      serverInstance = null;
    }
  });

  afterAll(async () => {
    if (serverInstance) {
      await serverInstance.stop();
    }
  });

  function startServer() {
    serverInstance = createHttpServer(mcpServer, {
      port: TEST_PORT,
      host: TEST_HOST,
      apiKey: TEST_API_KEY,
    });
    return serverInstance;
  }

  const authHeaders = { Authorization: `Bearer ${TEST_API_KEY}` };

  describe("Health endpoint", () => {
    test("returns 200 with status ok (no auth required)", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/health`);
      expect(response.status).toBe(200);
      const data = await response.json();
      expect(data.status).toBe("ok");
    });

    test("includes CORS header", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/health`);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });
  });

  describe("Authentication", () => {
    test("rejects request without Authorization header", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 1 }),
      });
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    });

    test("rejects request with invalid API key", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong-key",
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 1 }),
      });
      expect(response.status).toBe(401);
    });

    test("accepts valid Bearer token", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...authHeaders,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0" },
          },
          id: 1,
        }),
      });
      expect(response.status).toBe(200);
    });

    test("accepts raw token without Bearer prefix", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: TEST_API_KEY,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0" },
          },
          id: 1,
        }),
      });
      expect(response.status).toBe(200);
    });
  });

  describe("MCP endpoint", () => {
    test("returns 400 for non-initialize request without session", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
      });
      expect(response.status).toBe(400);
    });

    test("returns session ID on initialize", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...authHeaders,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0" },
          },
          id: 1,
        }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("Mcp-Session-Id")).toBeTruthy();
    });
  });

  describe("CORS", () => {
    test("handles OPTIONS preflight", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/mcp`, { method: "OPTIONS" });
      expect(response.status).toBe(204);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(response.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    });
  });

  describe("Routing", () => {
    test("returns 404 for unknown routes", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/unknown`);
      expect(response.status).toBe(404);
    });
  });

  describe("Server lifecycle", () => {
    test("stop() cleanly shuts down", async () => {
      const instance = startServer();

      const response = await fetch(`${BASE_URL}/health`);
      expect(response.status).toBe(200);

      await instance.stop();
      serverInstance = null;

      try {
        await fetch(`${BASE_URL}/health`);
        expect(true).toBe(false);
      } catch {
        // Expected: connection refused
      }
    });

    test("throws if no API key provided", () => {
      expect(() => {
        createHttpServer(mcpServer, {
          port: TEST_PORT + 1,
          host: TEST_HOST,
          apiKey: undefined,
        });
      }).toThrow("API key required");
    });
  });
});
