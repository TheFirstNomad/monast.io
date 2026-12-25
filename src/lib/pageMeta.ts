/**
 * Title and description for each public page.
 *
 * Pages render in the browser only, so a page cannot set its own tags on the
 * server. The root route reads the requested path and picks the matching entry
 * from this table, which puts the right title, description and canonical link
 * into the HTML that crawlers, link previews and AI tools fetch.
 */
export const SITE_ORIGIN = "https://monast.io";

export interface PageMeta {
  path: string;
  title: string;
  description: string;
}

export const PUBLIC_PAGES: PageMeta[] = [
  {
    path: "/browse",
    title: "Browse the marketplace | Monast",
    description: "Browse listings across apps, crypto coins, NFTs, domains and services. Every trade settles in USDC escrow on Arc.",
  },
  {
    path: "/apps",
    title: "Buy and sell apps | Monast",
    description: "Buy and sell apps, websites and software with USDC escrow on Monast.",
  },
  {
    path: "/crypto-coins",
    title: "Buy and sell crypto coins | Monast",
    description: "Buy and sell crypto coins over the counter with USDC escrow on Monast.",
  },
  {
    path: "/nfts",
    title: "Buy and sell NFTs | Monast",
    description: "Buy and sell NFTs and collectibles with USDC escrow on Monast.",
  },
  {
    path: "/domains",
    title: "Buy and sell domains | Monast",
    description: "Buy and sell domains and handles worldwide with USDC escrow on Monast.",
  },
  {
    path: "/pricing",
    title: "Spotlight | Monast",
    description: "Spotlight your listing on Monast. Featured placement is paid in USDC.",
  },
  {
    path: "/pro",
    title: "Pro sellers | Monast",
    description: "Monast Pro for sellers who list often. Paid in USDC.",
  },
  {
    path: "/for-freelancers",
    title: "For freelancers | Monast",
    description: "Sell design, development, writing and marketing services and get paid in USDC escrow on Monast.",
  },
  {
    path: "/for-crypto-traders",
    title: "For crypto traders | Monast",
    description: "Trade crypto and tokens over the counter with USDC escrow on Monast.",
  },
  {
    path: "/for-domain-sellers",
    title: "For domain sellers | Monast",
    description: "Sell domains, ENS names and handles worldwide with USDC escrow on Monast.",
  },
];

const BY_PATH = new Map(PUBLIC_PAGES.map((p) => [p.path, p]));

/** The entry for a requested path, or undefined for private, dynamic and unknown pages. */
export function pageMetaFor(pathname: string): PageMeta | undefined {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return BY_PATH.get(clean);
}
