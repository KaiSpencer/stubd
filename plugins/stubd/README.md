# stubd for Claude Code and Codex

Test an application against a local HTTP API. Ask the agent to simulate a 429 followed by a successful response and check how many times your client calls the endpoint.

The plugin provides one skill, `mock-http-api`. It uses the stubd CLI on macOS or Linux with Node.js and npm. The client and mock need to share a network namespace. No account, API key or MCP configuration is required. Use synthetic data. The agent can run a local server and may need npm access to obtain stubd.

See [installation and examples](https://stubd.vercel.app/guides/agents) and the [source](https://github.com/stubd/stubd). Licensed under MIT.

In Claude Code run `/plugin install stubd --marketplace stubd/stubd`. For Codex run `codex plugin marketplace add stubd/stubd` followed by `codex plugin add stubd@stubd-tools`.
