import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import type { OpenClawConfig } from "../config/config.js";
import { createOpenClawCodingTools } from "./pi-tools.js";

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function getTextContent(result?: { content?: Array<{ type: string; text?: string }> }) {
  const textBlock = result?.content?.find((block) => block.type === "text");
  return textBlock?.text ?? "";
}

describe("tool allowPaths", () => {
  it("enforces allowPaths for read/write/edit without sandboxing", async () => {
    await withTempDir("openclaw-allowpaths-", async (workspaceDir) => {
      const allowedDir = path.join(workspaceDir, "allowed");
      const otherDir = path.join(workspaceDir, "other");
      await fs.mkdir(allowedDir);
      await fs.mkdir(otherDir);

      await fs.writeFile(path.join(allowedDir, "read.txt"), "allowed read", "utf8");
      await fs.writeFile(path.join(otherDir, "read.txt"), "blocked read", "utf8");
      await fs.writeFile(path.join(allowedDir, "edit.txt"), "edit ok", "utf8");
      await fs.writeFile(path.join(otherDir, "edit.txt"), "edit blocked", "utf8");

      const cfg: OpenClawConfig = {
        tools: {
          read: { security: "allowlist", allowPaths: [allowedDir] },
          write: { security: "allowlist", allowPaths: [allowedDir] },
          edit: { security: "allowlist", allowPaths: [allowedDir] },
        },
      };

      const tools = createOpenClawCodingTools({ workspaceDir, config: cfg });
      const readTool = tools.find((tool) => tool.name === "read");
      const writeTool = tools.find((tool) => tool.name === "write");
      const editTool = tools.find((tool) => tool.name === "edit");

      expect(readTool).toBeDefined();
      expect(writeTool).toBeDefined();
      expect(editTool).toBeDefined();

      const readResult = await readTool?.execute("allow-read", { path: "allowed/read.txt" });
      expect(getTextContent(readResult)).toContain("allowed read");

      await expect(readTool?.execute("deny-read", { path: "other/read.txt" })).rejects.toThrow(
        /allowed roots/i,
      );

      await writeTool?.execute("allow-write", {
        path: "allowed/write.txt",
        content: "write ok",
      });
      const written = await fs.readFile(path.join(allowedDir, "write.txt"), "utf8");
      expect(written).toBe("write ok");

      await expect(
        writeTool?.execute("deny-write", { path: "other/write.txt", content: "blocked" }),
      ).rejects.toThrow(/allowed roots/i);

      await editTool?.execute("allow-edit", {
        path: "allowed/edit.txt",
        oldText: "ok",
        newText: "done",
      });
      const edited = await fs.readFile(path.join(allowedDir, "edit.txt"), "utf8");
      expect(edited).toBe("edit done");

      await expect(
        editTool?.execute("deny-edit", {
          path: "other/edit.txt",
          oldText: "blocked",
          newText: "nope",
        }),
      ).rejects.toThrow(/allowed roots/i);
    });
  });

  it("uses agent-specific allowPaths when configured", async () => {
    await withTempDir("openclaw-allowpaths-agent-", async (workspaceDir) => {
      const globalDir = path.join(workspaceDir, "global");
      const agentDir = path.join(workspaceDir, "agent");
      await fs.mkdir(globalDir);
      await fs.mkdir(agentDir);

      await fs.writeFile(path.join(globalDir, "read.txt"), "global read", "utf8");
      await fs.writeFile(path.join(agentDir, "read.txt"), "agent read", "utf8");

      const cfg: OpenClawConfig = {
        tools: {
          read: { security: "allowlist", allowPaths: [globalDir] },
        },
        agents: {
          list: [
            {
              id: "restricted",
              tools: {
                read: { security: "allowlist", allowPaths: [agentDir] },
              },
            },
          ],
        },
      };

      const tools = createOpenClawCodingTools({
        config: cfg,
        sessionKey: "agent:restricted:main",
        workspaceDir,
        agentDir: path.join(workspaceDir, "agent-config"),
      });
      const readTool = tools.find((tool) => tool.name === "read");
      expect(readTool).toBeDefined();

      const result = await readTool?.execute("agent-read", { path: "agent/read.txt" });
      expect(getTextContent(result)).toContain("agent read");

      await expect(readTool?.execute("agent-deny", { path: "global/read.txt" })).rejects.toThrow(
        /allowed roots/i,
      );
    });
  });

  it("rejects symlink paths within allowPaths", async () => {
    await withTempDir("openclaw-allowpaths-symlink-", async (workspaceDir) => {
      const allowedDir = path.join(workspaceDir, "allowed");
      const secretDir = path.join(workspaceDir, "secret");
      await fs.mkdir(allowedDir);
      await fs.mkdir(secretDir);

      await fs.writeFile(path.join(secretDir, "secret.txt"), "top secret", "utf8");
      await fs.symlink(secretDir, path.join(allowedDir, "link"));

      const cfg: OpenClawConfig = {
        tools: {
          read: { security: "allowlist", allowPaths: [allowedDir] },
        },
      };

      const tools = createOpenClawCodingTools({ workspaceDir, config: cfg });
      const readTool = tools.find((tool) => tool.name === "read");
      expect(readTool).toBeDefined();

      await expect(
        readTool?.execute("symlink-read", { path: "allowed/link/secret.txt" }),
      ).rejects.toThrow(/symlink/i);
    });
  });

  it("ignores allowPaths when security is full", async () => {
    await withTempDir("openclaw-allowpaths-full-", async (workspaceDir) => {
      const allowedDir = path.join(workspaceDir, "allowed");
      const otherDir = path.join(workspaceDir, "other");
      await fs.mkdir(allowedDir);
      await fs.mkdir(otherDir);

      await fs.writeFile(path.join(allowedDir, "read.txt"), "allowed read", "utf8");
      await fs.writeFile(path.join(otherDir, "read.txt"), "other read", "utf8");

      const cfg: OpenClawConfig = {
        tools: {
          read: { security: "full", allowPaths: [allowedDir] },
        },
      };

      const tools = createOpenClawCodingTools({ workspaceDir, config: cfg });
      const readTool = tools.find((tool) => tool.name === "read");
      expect(readTool).toBeDefined();

      const result = await readTool?.execute("full-read", { path: "other/read.txt" });
      expect(getTextContent(result)).toContain("other read");
    });
  });

  it("blocks read tool when security is deny", async () => {
    await withTempDir("openclaw-allowpaths-deny-", async (workspaceDir) => {
      const cfg: OpenClawConfig = {
        tools: {
          read: { security: "deny" },
        },
      };

      const tools = createOpenClawCodingTools({ workspaceDir, config: cfg });
      const readTool = tools.find((tool) => tool.name === "read");
      expect(readTool).toBeUndefined();
    });
  });
});
