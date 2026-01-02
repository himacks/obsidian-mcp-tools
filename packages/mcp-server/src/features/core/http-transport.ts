/**
 * HTTP Transport for MCP Server using SSE
 *
 * Uses SSEServerTransport for simpler SSE-based communication.
 * Endpoints:
 *   GET  /sse     - Establish SSE connection
 *   POST /message - Send messages (requires ?sessionId=...)
 *   GET  /health  - Health check
 */

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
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

// Store active transports by session ID
const transports = new Map<string, SSEServerTransport>();

/**
 * Validate Authorization header against API key
 */
function validateAuth(req: Request, apiKey: string): Response | null {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return Response.json(
      { error: "Missing Authorization header" },
      {
        status: 401,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "WWW-Authenticate": "Bearer",
        },
      },
    );
  }

  // Support both "Bearer <token>" and raw token
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : authHeader;
  if (token !== apiKey) {
    return Response.json(
      { error: "Invalid API key" },
      { status: 401, headers: { "Access-Control-Allow-Origin": "*" } },
    );
  }

  return null; // Auth successful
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
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
          },
        });
      }

      const corsHeaders = { "Access-Control-Allow-Origin": "*" };

      // Health check (no auth required)
      if (url.pathname === "/health") {
        return Response.json({ status: "ok" }, { headers: corsHeaders });
      }

      // Validate auth for protected endpoints
      const authError = validateAuth(req, apiKey);
      if (authError) return authError;

      // SSE endpoint - establish connection
      if (url.pathname === "/sse" && req.method === "GET") {
        logger.debug("New SSE connection request");

        return new Promise((resolve) => {
          // Track close handlers
          let closeHandler: (() => void) | null = null;

          // Create mock ServerResponse for SSEServerTransport
          const mockRes = {
            writeHead: (_status: number, _headers: Record<string, string>) => {
              // Headers handled by Bun Response
            },
            write: (data: string) => true, // Will be overwritten
            on: (event: string, handler: () => void) => {
              if (event === "close") {
                closeHandler = handler;
              }
            },
          };

          const transport = new SSEServerTransport("/message", mockRes as any);
          const sessionId = transport.sessionId;

          // Create streaming response
          const stream = new ReadableStream({
            start(controller) {
              const encoder = new TextEncoder();

              // Wire up the write function to the stream
              mockRes.write = (data: string) => {
                try {
                  controller.enqueue(encoder.encode(data));
                  return true;
                } catch {
                  return false;
                }
              };

              transports.set(sessionId, transport);

              transport.onclose = () => {
                logger.debug("SSE transport closed", { sessionId });
                transports.delete(sessionId);
                try {
                  controller.close();
                } catch {
                  // Already closed
                }
              };

              transport.onerror = (error) => {
                logger.error("SSE transport error", { sessionId, error });
                transports.delete(sessionId);
                try {
                  controller.close();
                } catch {
                  // Already closed
                }
              };

              // Connect and start transport
              mcpServer
                .connect(transport)
                .then(() => transport.start())
                .catch((err) => {
                  logger.error("Failed to start transport", { error: err });
                  transports.delete(sessionId);
                  try {
                    controller.close();
                  } catch {
                    // Already closed
                  }
                });
            },
            cancel() {
              // Client disconnected
              transports.delete(sessionId);
              closeHandler?.();
            },
          });

          resolve(
            new Response(stream, {
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
                ...corsHeaders,
              },
            }),
          );
        });
      }

      // Message endpoint - receive messages
      if (url.pathname === "/message" && req.method === "POST") {
        const sessionId = url.searchParams.get("sessionId");

        if (!sessionId) {
          return Response.json(
            { error: "Missing sessionId parameter" },
            { status: 400, headers: corsHeaders },
          );
        }

        const transport = transports.get(sessionId);
        if (!transport) {
          return Response.json(
            { error: "Session not found" },
            { status: 404, headers: corsHeaders },
          );
        }

        try {
          const body = await req.json();

          // Create mock request/response for SSEServerTransport
          const headers: Record<string, string> = {};
          req.headers.forEach((value, key) => {
            headers[key] = value;
          });
          const mockReq = {
            body,
            url: req.url,
            headers,
          };

          let responseBody = "";
          let responseStatus = 200;

          const mockRes = {
            writeHead: (status: number) => {
              responseStatus = status;
            },
            end: (data?: string) => {
              if (data) responseBody = data;
            },
          };

          await transport.handlePostMessage(mockReq as any, mockRes as any, body);

          return new Response(responseBody || null, {
            status: responseStatus,
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        } catch (err) {
          logger.error("Failed to handle message", { error: err, sessionId });
          return Response.json(
            { error: "Internal server error" },
            { status: 500, headers: corsHeaders },
          );
        }
      }

      return new Response("Not Found", { status: 404, headers: corsHeaders });
    },
  });

  logger.info(`MCP SSE server listening on http://${host}:${port}`);

  return {
    server: httpServer,
    stop: async () => {
      logger.info("Shutting down SSE server...");
      for (const transport of transports.values()) {
        await transport.close();
      }
      transports.clear();
      httpServer.stop();
    },
  };
}

export async function runHttpTransport(
  server: Server,
  options: HttpTransportOptions,
): Promise<void> {
  const instance = createHttpServer(server, options);

  console.log(`MCP SSE server listening on http://${options.host}:${options.port}`);
  console.log(`SSE endpoint: http://${options.host}:${options.port}/sse`);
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
