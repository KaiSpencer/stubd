import { defineConfig } from "vocs/config";

export default defineConfig({
  baseUrl: "https://stubd.vercel.app",
  title: "stubd",
  description:
    "Run a local HTTP mock server from your terminal, Claude Code, Codex or tests. Simulate rate limits, verify requests and test retries with real HTTP.",
  accentColor: "light-dark(#4545cf, #a8b4ff)",
  iconUrl: "/loop.svg",
  head: { script: [{ src: "/_vercel/insights/script.js", async: true }] },
  socials: [{ icon: "github", link: "https://github.com/stubd/stubd" }],
  sidebar: [
    {
      text: "Getting started",
      items: [
        { text: "Introduction", link: "/" },
        { text: "CLI quickstart", link: "/quickstart" },
        { text: "Coding agents and MCP", link: "/guides/agents" },
        { text: "Installation", link: "/installation" },
      ],
    },
    {
      text: "Guides",
      items: [
        { text: "Reusable mock APIs", link: "/guides/fixtures" },
        { text: "Point your app at a mock", link: "/guides/endpoint" },
        { text: "Match requests on one endpoint", link: "/guides/matching" },
        { text: "Test with JavaScript", link: "/guides/javascript" },
        { text: "Test with Effect", link: "/guides/effect" },
        { text: "Run tests in parallel", link: "/guides/parallel" },
      ],
    },
    {
      text: "Recipes",
      items: [
        { text: "Mock from the terminal", link: "/recipes/terminal" },
        { text: "429 and Retry-After", link: "/recipes/rate-limit" },
        { text: "Outage and recovery", link: "/recipes/outage" },
        { text: "Bun test", link: "/recipes/bun" },
        { text: "Jest", link: "/recipes/jest" },
        { text: "Playwright", link: "/recipes/playwright" },
        { text: "Vitest", link: "/recipes/vitest" },
        { text: "Run without Docker", link: "/recipes/without-docker" },
        { text: "Before the backend exists", link: "/recipes/frontend" },
        { text: "Parallel CI tests", link: "/recipes/parallel" },
        { text: "Claude Code", link: "/recipes/claude-code" },
        { text: "Codex", link: "/recipes/codex" },
      ],
    },
    {
      text: "Compare",
      items: [
        { text: "MSW", link: "/compare/msw" },
        { text: "Nock", link: "/compare/nock" },
        { text: "WireMock", link: "/compare/wiremock" },
        { text: "Mockoon", link: "/compare/mockoon" },
        { text: "JSON Server", link: "/compare/json-server" },
      ],
    },
    {
      text: "Concepts",
      items: [
        { text: "Rules and matching", link: "/concepts/rules" },
        { text: "Sessions and ports", link: "/concepts/lifecycle" },
      ],
    },
    {
      text: "Reference",
      items: [
        { text: "CLI", link: "/reference/cli" },
        { text: "JavaScript SDK", link: "/reference/javascript" },
        { text: "Effect SDK", link: "/reference/effect" },
        { text: "Troubleshooting", link: "/reference/errors" },
      ],
    },
  ],
});
