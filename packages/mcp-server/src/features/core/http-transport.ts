/**
 * HTTP Transport for MCP Server
 *
 * Uses WebStandardStreamableHTTPServerTransport for cross-platform compatibility.
 * Endpoints:
 *   POST /mcp - MCP messages (initialize, then use Mcp-Session-Id header)
 *   GET  /health - Health check
 */

import { randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { logger } from "$/shared";

export interface HttpTransportOptions {
  port: number;
  host: string;
  /** API key for authentication (defaults to process.env.OBSIDIAN_API_KEY) */
  apiKey?: string;
}

export interface HttpServerInstance {
  server: ReturnType<typeof Bun.serve>;
  stop: () => Promise<void>;
}

function addCorsHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Expose-Headers", "Mcp-Session-Id");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function createHttpServer(
  mcpServer: Server,
  options: HttpTransportOptions,
): HttpServerInstance {
  const { port, host } = options;
  const apiKey = options.apiKey ?? process.env.OBSIDIAN_API_KEY;

  if (!apiKey) {
    throw new Error("API key required: set apiKey option or OBSIDIAN_API_KEY env var");
  }

  const transports = new Map<string, WebStandardStreamableHTTPServerTransport>();

  const httpServer = Bun.serve({
    port,
    hostname: host,
    async fetch(req) {
      const url = new URL(req.url);

      // CORS preflight
      if (req.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers":
              "Content-Type, Accept, Authorization, Mcp-Session-Id, Last-Event-Id",
            "Access-Control-Expose-Headers": "Mcp-Session-Id",
          },
        });
      }

      // Health check (no auth)
      if (url.pathname === "/health") {
        return Response.json(
          { status: "ok" },
          { headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }

      // Only /mcp endpoint for MCP
      if (url.pathname !== "/mcp") {
        return new Response("Not Found", { status: 404 });
      }

      // Validate auth
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return Response.json(
          { error: "Missing Authorization header" },
          {
            status: 401,
            headers: { "Access-Control-Allow-Origin": "*", "WWW-Authenticate": "Bearer" },
          },
        );
      }

      const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
      if (token !== apiKey) {
        return Response.json(
          { error: "Invalid API key" },
          { status: 401, headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }

      try {
        const sessionId = req.headers.get("mcp-session-id");

        // Existing session
        if (sessionId && transports.has(sessionId)) {
          const transport = transports.get(sessionId)!;
          const response = await transport.handleRequest(req);
          return addCorsHeaders(response);
        }

        // New session (POST with initialize)
        if (req.method === "POST") {
          const body = await req.json();

          if (isInitializeRequest(body)) {
            const transport = new WebStandardStreamableHTTPServerTransport({
              sessionIdGenerator: () => randomUUID(),
              enableJsonResponse: true,
              onsessioninitialized: (newSessionId: string) => {
                logger.debug("Session initialized", { sessionId: newSessionId });
                transports.set(newSessionId, transport);
              },
              onsessionclosed: (closedSessionId: string) => {
                logger.debug("Session closed", { sessionId: closedSessionId });
                transports.delete(closedSessionId);
              },
            });

            await mcpServer.connect(transport);
            const response = await transport.handleRequest(req, { parsedBody: body });
            return addCorsHeaders(response);
          }

          return Response.json(
            { error: "No valid session. Send initialize request first." },
            { status: 400, headers: { "Access-Control-Allow-Origin": "*" } },
          );
        }

        return Response.json(
          { error: "Method not allowed. Use POST." },
          { status: 405, headers: { "Access-Control-Allow-Origin": "*", Allow: "POST" } },
        );
      } catch (error) {
        logger.error("Error handling MCP request", { error });
        return Response.json(
          { error: "Internal server error" },
          { status: 500, headers: { "Access-Control-Allow-Origin": "*" } },
        );
      }
    },
  });

  logger.info(`MCP HTTP server listening on http://${host}:${port}/mcp`);

  return {
    server: httpServer,
    stop: async () => {
      logger.info("Shutting down HTTP server...");
      for (const transport of transports.values()) {
        await transport.close();
      }
      httpServer.stop();
    },
  };
}

export async function runHttpTransport(
  server: Server,
  options: HttpTransportOptions,
): Promise<void> {
  const instance = createHttpServer(server, options);

  console.log(`MCP HTTP server listening on http://${options.host}:${options.port}/mcp`);
  console.log(`Health check: http://${options.host}:${options.port}/health`);

  await new Promise<void>((resolve) => {
    const shutdown = async () => {
      await instance.stop();
      resolve();
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}
