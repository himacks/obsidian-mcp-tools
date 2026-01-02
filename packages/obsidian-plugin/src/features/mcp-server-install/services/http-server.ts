/**
 * HTTP Server Management Service
 *
 * Manages the MCP server process when running in HTTP mode, allowing
 * access from WSL, Claude Code, Cursor, or other network contexts.
 */

import type McpToolsPlugin from "$/main";
import { logger } from "$/shared/logger";
import { spawn, type ChildProcess } from "child_process";
import { Notice } from "obsidian";
import { writable, type Writable } from "svelte/store";
import { getInstallPath } from "./status";

export interface HttpServerState {
  status: "stopped" | "starting" | "running" | "stopping" | "error";
  port: number;
  host: string;
  error?: string;
  pid?: number;
}

const DEFAULT_PORT = 28081;
const DEFAULT_HOST = "0.0.0.0";

// Module state
let serverProcess: ChildProcess | null = null;
let isIntentionallyStopping = false;
let currentState: HttpServerState = {
  status: "stopped",
  port: DEFAULT_PORT,
  host: DEFAULT_HOST,
};

// Svelte store for reactive UI updates
export const httpServerState: Writable<HttpServerState> = writable(currentState);

function updateState(newState: Partial<HttpServerState>) {
  currentState = { ...currentState, ...newState };
  httpServerState.set(currentState);
}

/**
 * Start the MCP server in HTTP mode
 */
export async function startHttpServer(
  plugin: McpToolsPlugin,
  options?: { port?: number; host?: string }
): Promise<void> {
  if (serverProcess) {
    throw new Error("Server is already running");
  }

  const port = options?.port ?? DEFAULT_PORT;
  const host = options?.host ?? DEFAULT_HOST;

  const installPath = await getInstallPath(plugin);
  if ("error" in installPath) {
    throw new Error(installPath.error);
  }

  const apiKey = plugin.getLocalRestApiKey();
  if (!apiKey) {
    throw new Error("Local REST API key is not configured. Please configure the Local REST API plugin first.");
  }

  logger.debug("Starting HTTP server", { port, host });
  updateState({ status: "starting", port, host, error: undefined });

  try {
    const isWindows = process.platform === "win32";
    const proc = spawn(
      isWindows ? `"${installPath.path}"` : installPath.path,
      ["--http", "--port", String(port), "--host", host],
      {
        env: { ...process.env, OBSIDIAN_API_KEY: apiKey },
        stdio: ["ignore", "pipe", "pipe"],
        shell: isWindows,
        detached: false,
      }
    );

    serverProcess = proc;
    const pid = proc.pid;
    logger.info("HTTP server process started", { pid, port, host });

    // Handle stdout - detect successful startup
    proc.stdout?.on("data", (data: Buffer) => {
      const output = data.toString().trim();
      logger.debug("HTTP server stdout:", { output });
      if (output.includes("listening on")) {
        updateState({ status: "running", pid });
        new Notice(`MCP HTTP server started on port ${port}`);
      }
    });

    // Handle stderr
    proc.stderr?.on("data", (data: Buffer) => {
      const output = data.toString().trim();
      logger.error("HTTP server stderr:", { output });
      new Notice(`MCP Server Error: ${output}`, 10000);
    });

    // Handle process exit - single handler for all exit scenarios
    proc.on("exit", (code, signal) => {
      logger.info("HTTP server process exited", { code, signal, isIntentionallyStopping });
      serverProcess = null;

      if (isIntentionallyStopping) {
        // Intentional stop - don't show error, don't reset flag (stopHttpServer will reset it)
        updateState({ status: "stopped", pid: undefined, error: undefined });
        new Notice("MCP HTTP server stopped");
      } else {
        // Unexpected exit
        updateState({
          status: "error",
          error: `Server exited unexpectedly (code: ${code}, signal: ${signal})`,
          pid: undefined,
        });
        new Notice("MCP HTTP server stopped unexpectedly");
      }
    });

    // Handle spawn errors
    proc.on("error", (error) => {
      logger.error("HTTP server process error", { error: error.message });
      serverProcess = null;
      updateState({ status: "error", error: error.message, pid: undefined });
      new Notice(`MCP HTTP server error: ${error.message}`);
    });

    // Wait for startup (2 seconds) - detect early failures
    await new Promise<void>((resolve, reject) => {
      const startupTimeout = setTimeout(() => {
        if (currentState.status === "starting") {
          updateState({ status: "running", pid });
          new Notice(`MCP HTTP server started on port ${port}`);
        }
        resolve();
      }, 2000);

      proc.once("error", (err) => {
        clearTimeout(startupTimeout);
        reject(err);
      });

      proc.once("exit", (code) => {
        clearTimeout(startupTimeout);
        // Only reject for startup failures, not intentional stops
        if (code !== 0 && code !== null && !isIntentionallyStopping) {
          reject(new Error(`Server exited with code ${code}`));
        }
      });
    });
  } catch (error) {
    serverProcess = null;
    const message = error instanceof Error ? error.message : "Failed to start server";
    updateState({ status: "error", error: message, pid: undefined });
    throw error;
  }
}

/**
 * Stop the HTTP server
 */
export async function stopHttpServer(): Promise<void> {
  if (!serverProcess) {
    updateState({ status: "stopped", error: undefined, pid: undefined });
    return;
  }

  const pid = serverProcess.pid;

  // Set flag BEFORE killing - must be synchronous
  isIntentionallyStopping = true;
  updateState({ status: "stopping" });

  // Kill the process (Windows needs taskkill, Unix uses SIGTERM)
  if (process.platform === "win32" && pid) {
    spawn("taskkill", ["/PID", String(pid), "/F", "/T"], { shell: true });
  } else {
    serverProcess.kill("SIGTERM");
  }

  // Wait for exit handler to update state, with timeout fallback
  return new Promise((resolve) => {
    const checkInterval = setInterval(() => {
      if (currentState.status === "stopped" || !serverProcess) {
        clearInterval(checkInterval);
        clearTimeout(fallbackTimeout);
        isIntentionallyStopping = false;
        resolve();
      }
    }, 100);

    const fallbackTimeout = setTimeout(() => {
      clearInterval(checkInterval);
      isIntentionallyStopping = false;
      serverProcess = null;
      updateState({ status: "stopped", pid: undefined, error: undefined });
      new Notice("MCP HTTP server stopped");
      resolve();
    }, 5000);
  });
}

/**
 * Check if the HTTP server is currently running
 */
export function isHttpServerRunning(): boolean {
  return serverProcess !== null && currentState.status === "running";
}

/**
 * Get the current HTTP server state
 */
export function getHttpServerState(): HttpServerState {
  return { ...currentState };
}

/**
 * Cleanup function to be called when plugin unloads
 */
export async function cleanupHttpServer(): Promise<void> {
  if (serverProcess) {
    logger.info("Cleaning up HTTP server on plugin unload");
    await stopHttpServer();
  }
}
