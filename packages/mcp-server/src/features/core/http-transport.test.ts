import { describe, expect, test, beforeAll, afterAll, afterEach } from "bun:test";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { createHttpServer, type HttpServerInstance } from "./http-transport";

const TEST_PORT = 28999;
const TEST_HOST = "127.0.0.1";
const TEST_API_KEY = "test-api-key-12345";
const BASE_URL = `http://${TEST_HOST}:${TEST_PORT}`;

describe("HTTP SSE Transport", () => {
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
      const response = await fetch(`${BASE_URL}/sse`);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
      const data = await response.json();
      expect(data.error).toContain("Missing Authorization");
    });

    test("rejects request with invalid API key", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/sse`, {
        headers: { Authorization: "Bearer wrong-key" },
      });
      expect(response.status).toBe(401);
      const data = await response.json();
      expect(data.error).toContain("Invalid API key");
    });

    test("accepts valid Bearer token", async () => {
      startServer();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1000);

      try {
        const response = await fetch(`${BASE_URL}/sse`, {
          headers: authHeaders,
          signal: controller.signal,
        });
        expect(response.status).toBe(200);
      } catch (error: unknown) {
        if (error instanceof Error && error.name !== "AbortError") {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    });

    test("accepts raw token without Bearer prefix", async () => {
      startServer();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1000);

      try {
        const response = await fetch(`${BASE_URL}/sse`, {
          headers: { Authorization: TEST_API_KEY },
          signal: controller.signal,
        });
        expect(response.status).toBe(200);
      } catch (error: unknown) {
        if (error instanceof Error && error.name !== "AbortError") {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    });
  });

  describe("SSE endpoint", () => {
    test("returns event-stream content type", async () => {
      startServer();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1000);

      try {
        const response = await fetch(`${BASE_URL}/sse`, {
          headers: authHeaders,
          signal: controller.signal,
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("text/event-stream");
      } catch (error: unknown) {
        if (error instanceof Error && error.name !== "AbortError") {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    });

    test("sends endpoint event with sessionId", async () => {
      startServer();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);

      try {
        const response = await fetch(`${BASE_URL}/sse`, {
          headers: authHeaders,
          signal: controller.signal,
        });
        const reader = response.body?.getReader();
        if (!reader) throw new Error("No body");

        const decoder = new TextDecoder();
        let received = "";

        for (let i = 0; i < 5; i++) {
          const { value, done } = await reader.read();
          if (done) break;
          received += decoder.decode(value);
          if (received.includes("event: endpoint")) break;
        }

        expect(received).toContain("event: endpoint");
        expect(received).toContain("/message?sessionId=");
      } catch (error: unknown) {
        if (error instanceof Error && error.name !== "AbortError") {
          throw error;
        }
      } finally {
        clearTimeout(timeout);
      }
    });
  });

  describe("Message endpoint", () => {
    test("returns 401 without auth", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/message?sessionId=test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 1 }),
      });
      expect(response.status).toBe(401);
    });

    test("returns 400 without sessionId", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 1 }),
      });
      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error).toContain("sessionId");
    });

    test("returns 404 for invalid sessionId", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/message?sessionId=invalid`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ jsonrpc: "2.0", method: "test", id: 1 }),
      });
      expect(response.status).toBe(404);
      const data = await response.json();
      expect(data.error).toContain("Session not found");
    });
  });

  describe("CORS", () => {
    test("handles OPTIONS preflight with Authorization header allowed", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/sse`, { method: "OPTIONS" });
      expect(response.status).toBe(204);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
      expect(response.headers.get("Access-Control-Allow-Methods")).toContain("GET");
      expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
      expect(response.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    });
  });

  describe("Routing", () => {
    test("returns 404 for unknown routes", async () => {
      startServer();
      const response = await fetch(`${BASE_URL}/unknown`, {
        headers: authHeaders,
      });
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
        expect(true).toBe(false); // Should not reach here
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
