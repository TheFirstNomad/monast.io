import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { createAppKit } from "@reown/appkit/react";
import { ConnectorController } from "@reown/appkit-controllers";
import { type ReactNode } from "react";
import { CHAINS } from "@/lib/chains";

const projectId = import.meta.env.VITE_WALLET_CONNECT_PROJECT_ID || "3592c16759a9b6907bc4eb5afd455b15";

// monast.io is Arc-native. Both Arc networks are registered with the wallet
// connector so switching works whichever network a record settles on.
// USDC is the native gas token on Arc (18 decimals for msg.value).
const TESTNET = CHAINS["arc-testnet"];
const MAINNET = CHAINS["arc-mainnet"];

const toWagmiChain = (c: typeof TESTNET, testnet: boolean) =>
  ({
    id: c.id,
    name: c.label,
    nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
    rpcUrls: { default: { http: [c.rpc] } },
    blockExplorers: { default: { name: "ArcScan", url: c.explorer } },
    testnet,
  }) as any;

const arcTestnet = toWagmiChain(TESTNET, true);
const arcMainnet = toWagmiChain(MAINNET, false);

const networks = [arcTestnet, arcMainnet] as const;

const wagmiAdapter = new WagmiAdapter({
  projectId,
  networks: networks as any,
});

// Wallet list order shown in the connect modal (Reown wallet registry IDs).
const FEATURED_WALLETS = [
  // MetaMask
  "c57ca95b47569778a828d19178114f4db188b89b763c899ba0be274e97267d96",
  // OKX Wallet
  "971e689d0a5be527bac79629b4ee9b925e82208e5168b733496a09c0faed0709",
  // Trust Wallet
  "4622a2b2d6af1c9844944291e5e7351a6aa24cd7b23099efac1b2fd875da31a0",
  // Coinbase / Base App wallet
  "fd20dc426fb37566d803205b19bbc1d4096b248ac04548e3cfb6b3a38bd033aa",
  // Binance Wallet
  "8a0ee50d1f22f6651afcae7eb4253e52a3310b32df22797c96c4b39b1f2c8f7d",
];

// Wallets we never want in the list (generic QR pairing + browser wallets we don't support).
const EXCLUDED_WALLETS = [
  // WalletConnect (generic QR row)
  "c1cd6b3b1a1d3e0e0b5a1b4b1e4c5b0b7d3e3b8b0c1f6f3e1e2d5a4c8b9e0f11",
  // Brave Wallet
  "ecc4036f814562b41a5268adc86270fba1365471402006302e70169465b7ac18",
];

createAppKit({
  adapters: [wagmiAdapter],
  networks: networks as any,
  projectId,
  metadata: {
    name: "monast.io",
    description: "Buy & sell anything worldwide with USDC. Trustless escrow marketplace.",
    url: typeof window !== "undefined" ? window.location.origin : "https://monast.io",
    icons: [],
  },
  themeMode: "dark",
  themeVariables: {
    "--w3m-accent": "hsl(210, 79%, 55%)",
    "--w3m-border-radius-master": "2px",
  },
  // No generic "WalletConnect / QR CODE" row, no "Search Wallet 70+" list.
  enableWalletConnect: false,
  allWallets: "HIDE",
  excludeWalletIds: EXCLUDED_WALLETS,
  featuredWalletIds: FEATURED_WALLETS,
  // Wallets only. Without this, Reown applies the cloud project's own
  // email/social settings over the local `features` below, which can show an
  // email box and a Google button inside the wallet picker. Google sign-in on
  // monast.io is Circle's, not Reown's.
  // `basic` is read at runtime by AppKit 1.8.x but missing from its option
  // types, so it is passed through a spread.
  ...({ basic: true } as object),
  features: {
    email: false,
    socials: false,
    swaps: false,
    send: false,
    receive: false,
    onramp: false,
    history: false,
    allWallets: false,
  },
});

/**
 * AppKit still registers an internal "WalletConnect (QR CODE)" connector even with
 * enableWalletConnect: false. monast.io is direct-connect only, so we strip that
 * connector out of the modal list whenever it reappears.
 */
const stripWalletConnectRow = () => {
  const isWc = (c: any) => c?.id === "walletConnect" || c?.type === "WALLET_CONNECT";
  const all = ConnectorController.state.allConnectors;
  if (all?.some(isWc)) {
    ConnectorController.state.allConnectors = all.filter((c: any) => !isWc(c));
  }
  const list = ConnectorController.state.connectors;
  if (list?.some(isWc)) {
    ConnectorController.setConnectors(list.filter((c: any) => !isWc(c)) as any);
  }
};

stripWalletConnectRow();
ConnectorController.subscribeKey("connectors", stripWalletConnectRow);

// Public browsing data changes slowly, so cached results are reused for a short
// window instead of refetching on every navigation or tab focus.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 45_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export function Web3Provider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiAdapter.wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
