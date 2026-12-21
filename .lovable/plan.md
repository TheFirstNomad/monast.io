# Hide the agent section

## Public interface
- Remove the homepage banner promoting the Monast agent API.
- Remove the footer’s “Agents” column and its API documentation/access links.
- Replace both “Search the market or ask an agent” search placeholders with neutral marketplace search wording.
- Remove the escrow API link from the escrow information card while preserving the rest of its buyer-protection content.

## Direct access and discovery
- Unregister the public `/agents`, `/agent-billing`, and `/escrow-api` routes, plus the `/agent-docs` link target if present, so direct visits show the normal not-found page. Keep the page source files for later re-enablement.
- Remove agent-specific entries from the public sitemap and route metadata.
- Stop publicly advertising the agent API through `llms.txt`, `agents.txt`, and the agent/x402 discovery manifests; retain their source history for restoration when the feature is ready.

## Preserve existing systems
- Do not change agent API or MCP backend functions, authentication, database tables, wallets, escrow settlement, listings, or trade flows.
- Do not delete the agent page components or backend implementation; this is a visibility change only.

## Verification
- Check the homepage, navigation, footer, search, and escrow information card for remaining agent entry points.
- Confirm the hidden routes no longer render agent or API screens and ordinary marketplace routes still work.
- Confirm public discovery files no longer advertise the unfinished agent service, then review the latest build result.
