import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test } from "../support/fixtures";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { openAgentRoute } from "../support/helpers/mock-agent";
import { composerLocator, expectComposerVisible } from "../support/helpers/composer";
import { seedWorkspace } from "../support/helpers/seed-client";

const qaDir = process.env.PASEO_MCP_QA_DIR!;
test.use({
  e2eDaemonEnvironment: {
    PATH: path.join(qaDir, "bin") + path.delimiter + process.env.PATH,
    CLAUDE_CONFIG_DIR: path.join(qaDir, "claude"),
    DISABLE_TELEMETRY: "1",
  },
});

async function verifyReconnect(page: Page, testInfo: TestInfo) {
  test.setTimeout(120_000);
  const workspace = await seedWorkspace({ repoPrefix: "claude-mcp-qa-" });
  const client = await connectDaemonClient<DaemonClient>({ clientIdPrefix: "claude-mcp-qa" });
  try {
    const script = path.join(workspace.repoPath, "mcp.cjs");
    const ready = path.join(workspace.repoPath, "ready");
    await writeFile(script, `
      const fs = require("node:fs");
      if (process.argv[2] && !fs.existsSync(process.argv[2])) process.exit(1);
      const rl = require("node:readline").createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const request = JSON.parse(line);
        if (request.id == null) return;
        const result = request.method === "initialize"
          ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "qa", version: "1.0.0" } }
          : request.method === "tools/list" ? { tools: [] } : {};
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");
      });
    `);
    const agent = await client.createAgent({
      config: {
        provider: "claude",
        cwd: workspace.repoPath,
        title: "Claude MCP QA",
        mcpServers: {
          "qa-retry": { type: "stdio", command: process.execPath, args: [script, ready] },
          "qa-stable": { type: "stdio", command: process.execPath, args: [script] },
        },
      },
      workspaceId: workspace.workspaceId,
    });
    await expect
      .poll(async () => (await client.listAgentMcpServers(agent.id)).find(({ name }) => name === "qa-retry")?.status)
      .toBe("failed");
    await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: agent.id });
    await expectComposerVisible(page);
    const input = composerLocator(page);
    await input.fill("/mc");
    const suggestion = page.getByText("Show MCP servers for this agent", { exact: true }).first();
    await expect(suggestion).toBeVisible();
    await suggestion.click();
    const sheet = page.getByTestId("agent-mcp-servers-sheet").filter({ visible: true });
    await expect(sheet).toBeVisible();
    await expect(page.getByText("qa-retry", { exact: true })).toBeVisible();
    await expect(page.getByText("Failed", { exact: true })).toBeVisible();
    await expect(page.getByText("qa-stable", { exact: true })).toBeVisible();
    await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("mcp-failed.png") });
    await writeFile(ready, "");
    await page.getByRole("button", { name: "Reconnect qa-retry", exact: true }).click();
    await expect(page.getByText("Failed", { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await client.listAgentMcpServers(agent.id))
      .filter(({ name }) => name.startsWith("qa-")).sort((a, b) => a.name.localeCompare(b.name)))
      .toEqual([{ name: "qa-retry", status: "connected" }, { name: "qa-stable", status: "connected" }]);
    expect((await client.fetchAgentTimeline(agent.id)).entries).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath("mcp-reconnected.png") });
  } finally {
    await client.close();
    await workspace.cleanup();
  }
}

test.describe("Wide viewport", () => {
  test.use({ viewport: { width: 1280, height: 720 } });
  test("reconnects a failed MCP server in the current agent", ({ page }, testInfo) =>
    verifyReconnect(page, testInfo),
  );
});

test.describe("Compact viewport", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("reconnects a failed MCP server in the current agent", ({ page }, testInfo) =>
    verifyReconnect(page, testInfo),
  );
});
