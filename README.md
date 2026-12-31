# Claude agent MCP reconnect QA

Feature commit `4d6edfb1e27bca0e105a358ca87e01920bca697d`

Playwright drove Chromium on macOS using Claude Code 2.1.354 and an isolated Paseo daemon. The test uses two local stdio servers, makes the failed server available, clicks Reconnect, and checks both final statuses and the empty conversation timeline.

## Reproduce the browser test

Build the app dependencies and CLI. Set `PASEO_MCP_QA_DIR` to a scratch directory containing a `bin/claude` symlink to Claude Code 2.1.354 and an empty `claude/` directory. Copy the test file into `packages/app/e2e/browser/` before running the command.

```sh
npm run build:app-deps
npm run build --workspace=@getpaseo/cli
E2E_RECORD_VIDEO=1 EXPO_UNSTABLE_HEADLESS=1 npm exec --workspace=@getpaseo/app -- playwright test --project=browser e2e/browser/mcp-qa.local.spec.ts
```

```text
✓  1 [browser] › e2e/browser/mcp-qa.local.spec.ts:85:7 › Wide viewport › reconnects a failed MCP server in the current agent (5.2s)
✓  2 [browser] › e2e/browser/mcp-qa.local.spec.ts:92:7 › Compact viewport › reconnects a failed MCP server in the current agent (6.6s)
2 passed (32.0s)
```

## Targeted checks

```sh
cd packages/app
npx --no-install vitest run src/client-slash-commands/index.test.ts src/agent-commands/available-commands.test.ts --bail=1
```

```text
Test Files  2 passed (2)
Tests  9 passed (9)
```

```sh
cd packages/server
npx --no-install vitest run src/server/agent/providers/claude/agent.redesign.test.ts --bail=1
```

```text
Test Files  1 passed (1)
Tests  61 passed (61)
```

```sh
cd packages/client
npx --no-install vitest run src/daemon-client.test.ts --bail=1 -t 'agentMcpServers|listAgentMcpServers|reconnectAgentMcpServer'
```

```text
Test Files  1 passed (1)
Tests  8 passed | 785 skipped (793)
```

```sh
cd packages/protocol
npx --no-install vitest run tests/validation/ws-outbound.test.ts --bail=1
```

```text
Test Files  1 passed (1)
Tests  18 passed (18)
```

## macOS desktop and repository checks

Tested commit `6c39fa90700b559db3a8da0769a37c8d6263b7e6` after merging main. The browser and targeted Vitest results above are from the feature commit before that merge.

For the Electron development build, use the same `PASEO_MCP_QA_DIR` setup as the browser test. Copy `mcp-electron.local.spec.ts` into `packages/desktop/e2e/` and run these commands from the repository root after building the app dependencies and CLI.

```sh
npm run build:main --workspace=@getpaseo/desktop
E2E_DESKTOP_RUNTIME=1 EXPO_UNSTABLE_HEADLESS=1 npm exec --workspace=@getpaseo/desktop -- playwright test --config=playwright.config.ts --project=desktop e2e/mcp-electron.local.spec.ts
```

```text
  ✓  1 [desktop] › e2e/mcp-electron.local.spec.ts:154:1 › reconnects a failed MCP server in Electron (8.8s)
[e2e] Worker 0 daemon stopped
[e2e] Metro stopped

  1 passed (24.8s)
```

The fixture records every start of the healthy server. It checks that the file contains one PID before reconnecting the failed server and has exactly the same contents afterward. See the [recording](mac-reconnect.webm), [initial status](mac-failed.png) and [final status](mac-connected.png).

Repository checks ran without the local Playwright fixtures in the source tree. All commands exited with status 0.

- [`npm run typecheck`](typecheck.log)
- [`npm run lint`](lint.log)
- [`npm run format:check`](format.log)
- [`npm run format`](format-write.log) in a clean worktree followed by `git diff --exit-code --stat` with no output.
