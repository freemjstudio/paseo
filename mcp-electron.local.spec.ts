import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { expect, test as base } from "../../app/e2e/support/fixtures";
import { connectDaemonClient } from "../../app/e2e/support/helpers/daemon-client-loader";
import { buildAgentRoute } from "../../app/e2e/support/helpers/mock-agent";
import { composerLocator, expectComposerVisible } from "../../app/e2e/support/helpers/composer";
import { seedWorkspace } from "../../app/e2e/support/helpers/seed-client";

const qaDir = process.env.PASEO_MCP_QA_DIR!;
import { _electron as electron } from "playwright";
import { getE2EDaemonPort, getE2EDaemonHome } from "../../app/e2e/support/helpers/daemon-port";

let cleanupWorkspace: (() => Promise<void>) | undefined;
const test = base.extend({
  page: async ({ baseURL, e2eWorker }, use, testInfo) => {
    void e2eWorker;
    const port = getE2EDaemonPort();
    const env = {
      ...process.env,
      HOME: getE2EDaemonHome(),
      PASEO_HOME: process.env.E2E_PASEO_HOME!,
      PASEO_LISTEN: "127.0.0.1:" + port,
      PASEO_DAEMON_ENDPOINT: "localhost:" + port,
      PASEO_ELECTRON_USER_DATA_DIR: testInfo.outputPath("profile"),
      EXPO_DEV_URL: baseURL!,
      EXPO_PORT: process.env.E2E_METRO_PORT!,
      PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
      PASEO_DICTATION_ENABLED: "0",
      PASEO_VOICE_MODE_ENABLED: "0",
    };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({
      args: [path.resolve(process.cwd(), "dist/main.js")],
      env,
      recordVideo: { dir: testInfo.outputPath("video"), size: { width: 1200, height: 800 } },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForURL(baseURL! + "/**", { waitUntil: "commit" });
      await use(page);
    } finally {
      await app.close();
      await cleanupWorkspace?.();
    }
  },
});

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
    const starts = path.join(workspace.repoPath, "stable-starts");
    const ready = path.join(workspace.repoPath, "ready");
    await writeFile(
      script,
      `
      const fs = require("node:fs");
      if (process.argv[2] === "stable") fs.appendFileSync(process.argv[3], String(process.pid) + "\\n");
      else if (!fs.existsSync(process.argv[2])) process.exit(1);
      const rl = require("node:readline").createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const request = JSON.parse(line);
        if (request.id == null) return;
        const result = request.method === "initialize"
          ? { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "qa", version: "1.0.0" } }
          : request.method === "tools/list" ? { tools: [] } : {};
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");
      });
    `,
    );
    const agent = await client.createAgent({
      config: {
        provider: "claude",
        cwd: workspace.repoPath,
        title: "Claude MCP QA",
        mcpServers: {
          "qa-retry": { type: "stdio", command: process.execPath, args: [script, ready] },
          "qa-stable": {
            type: "stdio",
            command: process.execPath,
            args: [script, "stable", starts],
          },
        },
      },
      workspaceId: workspace.workspaceId,
    });
    await expect
      .poll(
        async () =>
          (await client.listAgentMcpServers(agent.id)).find(({ name }) => name === "qa-retry")
            ?.status,
      )
      .toBe("failed");
    await page.goto(new URL(buildAgentRoute(workspace.workspaceId, agent.id), page.url()).href, {
      waitUntil: "commit",
    });
    await page.waitForURL(
      (url) => url.pathname.includes("/workspace/") && !url.searchParams.has("open"),
      { timeout: 60_000, waitUntil: "commit" },
    );
    await expectComposerVisible(page);
    const input = composerLocator(page);
    await input.fill("/mc");
    const suggestion = page.getByText("Show MCP servers for this agent", { exact: true }).first();
    await expect(suggestion).toBeVisible();
    // Pause on each state so the recording is readable.
    await page.waitForTimeout(1000);
    await suggestion.click();
    const sheet = page.getByTestId("agent-mcp-servers-sheet").filter({ visible: true });
    await expect(sheet).toBeVisible();
    await expect(page.getByText("qa-retry", { exact: true })).toBeVisible();
    await expect(page.getByText("Failed", { exact: true })).toBeVisible();
    await expect(page.getByText("qa-stable", { exact: true })).toBeVisible();
    await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
    await page.waitForTimeout(1600);
    const initialStarts = await readFile(starts, "utf8");
    expect(initialStarts.trim()).toMatch(/^\d+$/);
    await page.screenshot({ path: testInfo.outputPath("mcp-failed.png") });
    await writeFile(ready, "");
    await page.getByRole("button", { name: "Reconnect qa-retry", exact: true }).click();
    await expect(page.getByText("Failed", { exact: true })).toHaveCount(0);
    await expect
      .poll(async () =>
        (await client.listAgentMcpServers(agent.id))
          .filter(({ name }) => name.startsWith("qa-"))
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
      .toEqual([
        { name: "qa-retry", status: "connected" },
        { name: "qa-stable", status: "connected" },
      ]);
    expect((await client.fetchAgentTimeline(agent.id)).entries).toEqual([]);
    await page.waitForTimeout(1800);
    expect(await readFile(starts, "utf8")).toBe(initialStarts);
    await page.screenshot({ path: testInfo.outputPath("mcp-reconnected.png") });
  } finally {
    await client.close();
    cleanupWorkspace = () => workspace.cleanup();
  }
}

test("reconnects a failed MCP server in Electron", ({ page }, testInfo) =>
  verifyReconnect(page, testInfo));
