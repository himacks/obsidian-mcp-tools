import { describe, expect, test } from "bun:test";
import { parseCliArgs } from "./parseCliArgs";

describe("parseCliArgs", () => {
  describe("transport mode", () => {
    test("defaults to stdio when no flags or env vars", () => {
      const result = parseCliArgs({ args: [], env: {} });
      expect(result.transport).toBe("stdio");
    });

    test("returns http when --http flag is present", () => {
      const result = parseCliArgs({ args: ["--http"], env: {} });
      expect(result.transport).toBe("http");
    });

    test("returns http when MCP_TRANSPORT=http env var is set", () => {
      const result = parseCliArgs({ args: [], env: { MCP_TRANSPORT: "http" } });
      expect(result.transport).toBe("http");
    });

    test("--http flag takes precedence over missing env var", () => {
      const result = parseCliArgs({ args: ["--http"], env: { MCP_TRANSPORT: "stdio" } });
      expect(result.transport).toBe("http");
    });

    test("returns stdio when MCP_TRANSPORT is not http", () => {
      const result = parseCliArgs({ args: [], env: { MCP_TRANSPORT: "stdio" } });
      expect(result.transport).toBe("stdio");
    });
  });

  describe("port parsing", () => {
    test("defaults to 28081 when no flags or env vars", () => {
      const result = parseCliArgs({ args: [], env: {} });
      expect(result.port).toBe(28081);
    });

    test("parses port from --port flag", () => {
      const result = parseCliArgs({ args: ["--port", "3000"], env: {} });
      expect(result.port).toBe(3000);
    });

    test("parses port from MCP_PORT env var", () => {
      const result = parseCliArgs({ args: [], env: { MCP_PORT: "5000" } });
      expect(result.port).toBe(5000);
    });

    test("--port flag takes precedence over MCP_PORT env var", () => {
      const result = parseCliArgs({
        args: ["--port", "3000"],
        env: { MCP_PORT: "5000" },
      });
      expect(result.port).toBe(3000);
    });

    test("handles --port with --http flag", () => {
      const result = parseCliArgs({ args: ["--http", "--port", "8080"], env: {} });
      expect(result.port).toBe(8080);
      expect(result.transport).toBe("http");
    });

    test("handles port in different argument positions", () => {
      const result = parseCliArgs({ args: ["--port", "9000", "--http"], env: {} });
      expect(result.port).toBe(9000);
    });
  });

  describe("host parsing", () => {
    test("defaults to 127.0.0.1 when no flags or env vars", () => {
      const result = parseCliArgs({ args: [], env: {} });
      expect(result.host).toBe("127.0.0.1");
    });

    test("parses host from --host flag", () => {
      const result = parseCliArgs({ args: ["--host", "0.0.0.0"], env: {} });
      expect(result.host).toBe("0.0.0.0");
    });

    test("parses host from MCP_HOST env var", () => {
      const result = parseCliArgs({ args: [], env: { MCP_HOST: "192.168.1.100" } });
      expect(result.host).toBe("192.168.1.100");
    });

    test("--host flag takes precedence over MCP_HOST env var", () => {
      const result = parseCliArgs({
        args: ["--host", "0.0.0.0"],
        env: { MCP_HOST: "192.168.1.100" },
      });
      expect(result.host).toBe("0.0.0.0");
    });

    test("handles localhost value", () => {
      const result = parseCliArgs({ args: ["--host", "localhost"], env: {} });
      expect(result.host).toBe("localhost");
    });
  });

  describe("combined arguments", () => {
    test("parses all flags together", () => {
      const result = parseCliArgs({
        args: ["--http", "--port", "3000", "--host", "0.0.0.0"],
        env: {},
      });
      expect(result.transport).toBe("http");
      expect(result.port).toBe(3000);
      expect(result.host).toBe("0.0.0.0");
    });

    test("parses all env vars together", () => {
      const result = parseCliArgs({
        args: [],
        env: {
          MCP_TRANSPORT: "http",
          MCP_PORT: "8080",
          MCP_HOST: "0.0.0.0",
        },
      });
      expect(result.transport).toBe("http");
      expect(result.port).toBe(8080);
      expect(result.host).toBe("0.0.0.0");
    });

    test("flags take precedence over env vars", () => {
      const result = parseCliArgs({
        args: ["--http", "--port", "3000", "--host", "127.0.0.1"],
        env: {
          MCP_TRANSPORT: "stdio",
          MCP_PORT: "8080",
          MCP_HOST: "0.0.0.0",
        },
      });
      expect(result.transport).toBe("http");
      expect(result.port).toBe(3000);
      expect(result.host).toBe("127.0.0.1");
    });
  });

  describe("edge cases", () => {
    test("handles missing port value after --port flag", () => {
      const result = parseCliArgs({ args: ["--port"], env: {} });
      expect(result.port).toBe(28081); // Falls back to default
    });

    test("handles missing host value after --host flag", () => {
      const result = parseCliArgs({ args: ["--host"], env: {} });
      expect(result.host).toBe("127.0.0.1"); // Falls back to default
    });

    test("ignores unrelated arguments", () => {
      const result = parseCliArgs({
        args: ["--version", "--help", "--unknown", "value"],
        env: {},
      });
      expect(result.transport).toBe("stdio");
      expect(result.port).toBe(28081);
      expect(result.host).toBe("127.0.0.1");
    });
  });
});
