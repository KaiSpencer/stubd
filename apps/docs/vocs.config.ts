import { defineConfig } from "vocs/config";

export default defineConfig({
  title: "stubd",
  description:
    "Mock APIs in one command. Create local HTTP endpoints and change responses from your terminal, in your tests or through a coding agent with MCP.",
  accentColor: "light-dark(#4545cf, #a8b4ff)",
  iconUrl: "/loop.svg",
  head: { script: [{ src: "/_vercel/insights/script.js", async: true }] },
  socials: [{ icon: "github", link: "https://github.com/KaiSpencer/stubd" }],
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
        { text: "Point your app at a mock", link: "/guides/endpoint" },
        { text: "Match requests on one endpoint", link: "/guides/matching" },
        { text: "Test with JavaScript", link: "/guides/javascript" },
        { text: "Test with Effect", link: "/guides/effect" },
        { text: "Run tests in parallel", link: "/guides/parallel" },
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
