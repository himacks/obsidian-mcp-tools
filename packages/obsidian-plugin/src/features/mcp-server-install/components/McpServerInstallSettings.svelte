<script lang="ts">
  import type McpToolsPlugin from "$/main";
  import { FULL_LOGGER_FILENAME, loadDependenciesArray } from "$/shared";
  import { Notice } from "obsidian";
  import { dirname } from "path";
  import { onMount, onDestroy } from "svelte";
  import {
    removeFromClaudeConfig,
    updateClaudeConfig,
  } from "../services/config";
  import {
    httpServerState,
    startHttpServer,
    stopHttpServer,
  } from "../services/http-server";
  import { installMcpServer } from "../services/install";
  import { getInstallationStatus } from "../services/status";
  import { uninstallServer } from "../services/uninstall";
  import type { InstallationStatus } from "../types";
  import { openFolder } from "../utils/openFolder";

  export let plugin: McpToolsPlugin;

  // Dependencies and API key status
  const deps = loadDependenciesArray(plugin);

  // Installation status
  let status: InstallationStatus = {
    state: "not installed",
    versions: {},
  };
  onMount(async () => {
    status = await getInstallationStatus(plugin);
  });

  // Handle installation
  async function handleInstall() {
    try {
      const apiKey = await plugin.getLocalRestApiKey();
      if (!apiKey) {
        throw new Error("Local REST API key is not configured");
      }

      status = { ...status, state: "installing" };
      const installPath = await installMcpServer(plugin);

      // Update Claude config
      await updateClaudeConfig(plugin, installPath.path, apiKey);

      status = await getInstallationStatus(plugin);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Installation failed";
      status = { ...status, state: "error", error: message };
      new Notice(message);
    }
  }

  // Handle uninstall
  async function handleUninstall() {
    try {
      status = { ...status, state: "installing" };
      await uninstallServer(plugin);
      await removeFromClaudeConfig();
      status = { ...status, state: "not installed" };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Uninstallation failed";
      status = {
        ...status,
        state: "error",
        error: message,
      };
      new Notice(message);
    }
  }

  // HTTP Server configuration
  let httpPort = 28081;
  let httpHost = "0.0.0.0";

  // Handle HTTP server toggle
  async function handleHttpServerToggle() {
    try {
      if ($httpServerState.status === "running") {
        await stopHttpServer();
      } else if ($httpServerState.status === "stopped" || $httpServerState.status === "error") {
        await startHttpServer(plugin, { port: httpPort, host: httpHost });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Server operation failed";
      new Notice(message);
    }
  }
</script>

<div class="installation-status">
  <h3>Installation status</h3>

  {#if status.state === "no api key"}
    <div class="error-message">Please configure the Local REST API plugin</div>
  {:else if status.state === "not installed"}
    <div class="status-message">
      MCP Server is not installed
      <button on:click={handleInstall}>Install server</button>
    </div>
  {:else if status.state === "installing"}
    <div class="status-message">Installing MCP server...</div>
  {:else if status.state === "installed"}
    <div class="status-message">
      MCP Server v{status.versions.server} is installed
      <button on:click={handleUninstall}>Uninstall</button>
    </div>
  {:else if status.state === "outdated"}
    <div class="status-message">
      Update available (v{status.versions.server} -> v{status.versions.plugin})
      <button on:click={handleInstall}>Update</button>
    </div>
  {:else if status.state === "uninstalling"}
    <div class="status-message">Uninstalling MCP server...</div>
  {:else if status.state === "error"}
    <div class="error-message">{status.error}</div>
  {/if}
</div>

{#if status.state === "installed" || status.state === "outdated"}
<div class="http-server-section">
  <h3>HTTP Server Mode</h3>
  <p class="description">
    Run the MCP server over HTTP to access it from Claude Code, Cursor, WSL, or other network contexts.
  </p>

  <div class="http-server-controls">
    <div class="setting-item">
      <label>
        Port:
        <input
          type="number"
          bind:value={httpPort}
          min="1024"
          max="65535"
          disabled={$httpServerState.status === "running" || $httpServerState.status === "starting"}
        />
      </label>
    </div>

    <div class="setting-item">
      <label>
        Host:
        <select
          bind:value={httpHost}
          disabled={$httpServerState.status === "running" || $httpServerState.status === "starting"}
        >
          <option value="127.0.0.1">localhost only (127.0.0.1)</option>
          <option value="0.0.0.0">All interfaces (0.0.0.0)</option>
        </select>
      </label>
    </div>

    <div class="server-status">
      {#if $httpServerState.status === "stopped"}
        <span class="status-indicator stopped">Stopped</span>
        <button on:click={handleHttpServerToggle}>Start Server</button>
      {:else if $httpServerState.status === "starting"}
        <span class="status-indicator starting">Starting...</span>
      {:else if $httpServerState.status === "running"}
        <span class="status-indicator running">Running on port {$httpServerState.port}</span>
        <button on:click={handleHttpServerToggle}>Stop Server</button>
      {:else if $httpServerState.status === "stopping"}
        <span class="status-indicator stopping">Stopping...</span>
      {:else if $httpServerState.status === "error"}
        <span class="status-indicator error">Error: {$httpServerState.error}</span>
        <button on:click={handleHttpServerToggle}>Retry</button>
      {/if}
    </div>

    {#if $httpServerState.status === "running"}
      <div class="connection-info">
        <strong>Connection URL:</strong>
        <code>http://{$httpServerState.host === "0.0.0.0" ? "YOUR_IP" : $httpServerState.host}:{$httpServerState.port}/mcp</code>
        <div class="hint">
          <span>Add to your <code>~/.claude.json</code>:</span>
          <pre>{`{
  "mcpServers": {
    "obsidian-mcp-tools": {
      "type": "url",
      "url": "http://${$httpServerState.host === "0.0.0.0" ? "HOST_IP" : $httpServerState.host}:${$httpServerState.port}/mcp"
    }
  }
}`}</pre>
        </div>
      </div>
    {/if}
  </div>
</div>
{/if}

<div class="dependencies">
  <h3>Dependencies</h3>

  {#each $deps as dep (dep.id)}
    <div class="dependency-item">
      {#if dep.installed}
        ✅ {dep.name} is installed
      {:else}
        ❌
        {dep.name}
        {dep.required ? "(Required)" : "(Optional)"}
        {#if dep.url}<a href={dep.url} target="_blank">How to install?</a>{/if}
      {/if}
    </div>
  {/each}
</div>

<div class="links">
  <h3>Resources</h3>

  {#if status.path}
    <div class="link-item">
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <a on:click={() => status.dir && openFolder(status.dir)}>
        Server install folder
      </a>
    </div>
  {/if}

  <div class="link-item">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <a on:click={() => openFolder(dirname(FULL_LOGGER_FILENAME))}>
      Server log folder
    </a>
  </div>

  <div class="link-item">
    <a
      href="https://github.com/jacksteamdev/obsidian-mcp-tools"
      target="_blank"
    >
      GitHub repository
    </a>
  </div>
</div>

<style>
  .error-message {
    color: var(--text-error);
    margin-bottom: 1em;
  }

  .status-message {
    margin-bottom: 1em;
  }

  .dependency-item {
    margin-bottom: 0.5em;
  }

  .installed {
    color: var(--text-success);
  }

  .not-installed {
    color: var(--text-muted);
  }

  .link-item {
    margin-bottom: 0.5em;
  }

  button {
    margin-left: 0.5em;
  }

  /* HTTP Server Section Styles */
  .http-server-section {
    margin-top: 1.5em;
    padding: 1em;
    border: 1px solid var(--background-modifier-border);
    border-radius: 8px;
    background: var(--background-secondary);
  }

  .http-server-section h3 {
    margin-top: 0;
    margin-bottom: 0.5em;
  }

  .http-server-section .description {
    color: var(--text-muted);
    font-size: 0.9em;
    margin-bottom: 1em;
  }

  .http-server-controls {
    display: flex;
    flex-direction: column;
    gap: 0.75em;
  }

  .setting-item {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }

  .setting-item label {
    display: flex;
    align-items: center;
    gap: 0.5em;
    min-width: 60px;
  }

  .setting-item input[type="number"] {
    width: 100px;
  }

  .setting-item select {
    min-width: 200px;
  }

  .server-status {
    display: flex;
    align-items: center;
    gap: 0.75em;
    margin-top: 0.5em;
  }

  .status-indicator {
    padding: 0.25em 0.75em;
    border-radius: 4px;
    font-size: 0.9em;
    font-weight: 500;
  }

  .status-indicator.stopped {
    background: var(--background-modifier-error);
    color: var(--text-on-accent);
  }

  .status-indicator.starting,
  .status-indicator.stopping {
    background: var(--background-modifier-warning);
    color: var(--text-on-accent);
  }

  .status-indicator.running {
    background: var(--background-modifier-success);
    color: var(--text-on-accent);
  }

  .status-indicator.error {
    background: var(--background-modifier-error);
    color: var(--text-on-accent);
  }

  .connection-info {
    margin-top: 1em;
    padding: 0.75em;
    background: var(--background-primary);
    border-radius: 4px;
    font-size: 0.9em;
  }

  .connection-info code {
    background: var(--background-secondary-alt);
    padding: 0.1em 0.3em;
    border-radius: 3px;
  }

  .connection-info pre {
    background: var(--background-secondary-alt);
    padding: 0.75em;
    border-radius: 4px;
    overflow-x: auto;
    font-size: 0.85em;
    margin-top: 0.5em;
  }

  .connection-info .hint {
    color: var(--text-muted);
    margin-top: 0.5em;
    margin-bottom: 0;
  }
</style>
