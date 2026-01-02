import type { TransportMode } from "../features/core";

export interface CliArgs {
  transport: TransportMode;
  port: number;
  host: string;
}

export interface ParseCliArgsOptions {
  args: string[];
  env: Record<string, string | undefined>;
}

/**
 * Parse CLI arguments and environment variables for the MCP server.
 * Extracted for testability.
 */
export function parseCliArgs(options: ParseCliArgsOptions): CliArgs {
  const { args, env } = options;

  // Check for --http flag or MCP_TRANSPORT env var
  const httpFlagIndex = args.indexOf("--http");
  const useHttp = httpFlagIndex !== -1 || env.MCP_TRANSPORT === "http";

  // Parse port from --port flag or MCP_PORT env var
  let port = 28081; // Default port
  const portFlagIndex = args.indexOf("--port");
  if (portFlagIndex !== -1 && args[portFlagIndex + 1]) {
    port = parseInt(args[portFlagIndex + 1], 10);
  } else if (env.MCP_PORT) {
    port = parseInt(env.MCP_PORT, 10);
  }

  // Parse host from --host flag or MCP_HOST env var
  let host = "127.0.0.1"; // Default host (localhost only for security)
  const hostFlagIndex = args.indexOf("--host");
  if (hostFlagIndex !== -1 && args[hostFlagIndex + 1]) {
    host = args[hostFlagIndex + 1];
  } else if (env.MCP_HOST) {
    host = env.MCP_HOST;
  }

  return {
    transport: useHttp ? "http" : "stdio",
    port,
    host,
  };
}
