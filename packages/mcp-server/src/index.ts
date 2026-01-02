#!/usr/bin/env bun
import { logger } from "$/shared";
import { ObsidianMcpServer } from "./features/core";
import { getVersion } from "./features/version" with { type: "macro" };
import { parseCliArgs } from "./shared/parseCliArgs";

function parseArgs() {
  return parseCliArgs({
    args: process.argv.slice(2),
    env: process.env as Record<string, string | undefined>,
  });
}

function printHelp() {
  console.log(`
MCP Tools for Obsidian Server

Usage: mcp-server [options]

Options:
  --version       Show version number
  --help          Show this help message
  --http          Run in HTTP mode (default: stdio mode)
  --port <port>   HTTP server port (default: 28081, env: MCP_PORT)
  --host <host>   HTTP server host (default: 127.0.0.1, env: MCP_HOST)

Environment Variables:
  OBSIDIAN_API_KEY    Required. API key for Obsidian Local REST API
  OBSIDIAN_HOST       Obsidian REST API host (default: 127.0.0.1)
  OBSIDIAN_USE_HTTP   Use HTTP instead of HTTPS for Obsidian API
  MCP_TRANSPORT       Transport mode: "stdio" or "http"
  MCP_PORT            HTTP server port (when using http transport)
  MCP_HOST            HTTP server host (when using http transport)

Examples:
  # Run in stdio mode (for Claude Desktop)
  OBSIDIAN_API_KEY=your-key ./mcp-server

  # Run in HTTP mode on default port
  OBSIDIAN_API_KEY=your-key ./mcp-server --http

  # Run in HTTP mode on custom port, accessible from network
  OBSIDIAN_API_KEY=your-key ./mcp-server --http --port 3000 --host 0.0.0.0

  # Run from WSL connecting to Windows Obsidian
  OBSIDIAN_API_KEY=your-key OBSIDIAN_HOST=host.docker.internal ./mcp-server --http
`);
}

async function main() {
  try {
    // Verify required environment variables
    const API_KEY = process.env.OBSIDIAN_API_KEY;
    if (!API_KEY) {
      throw new Error("OBSIDIAN_API_KEY environment variable is required");
    }

    const { transport, port, host } = parseArgs();

    logger.debug("Starting MCP Tools for Obsidian server", {
      transport,
      port: transport === "http" ? port : undefined,
      host: transport === "http" ? host : undefined,
    });

    const server = new ObsidianMcpServer({
      transport,
      httpOptions:
        transport === "http"
          ? { port, host }
          : undefined,
    });

    await server.run();
    logger.debug("MCP Tools for Obsidian server stopped");
  } catch (error) {
    logger.fatal("Failed to start server", {
      error: error instanceof Error ? error.message : String(error),
    });
    await logger.flush();
    throw error;
  }
}

if (process.argv.includes("--version")) {
  try {
    console.log(getVersion());
  } catch (error) {
    console.error(`Error getting version: ${error}`);
    process.exit(1);
  }
} else if (process.argv.includes("--help")) {
  printHelp();
} else {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
