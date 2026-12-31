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
