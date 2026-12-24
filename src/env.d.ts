/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY: string;
  readonly VITE_SUPABASE_PROJECT_ID: string;
  readonly VITE_WALLET_CONNECT_PROJECT_ID?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_ARC_MAINNET_ENABLED?: string;
  readonly VITE_ARC_MAINNET_USDC?: string;
  readonly VITE_ARC_MAINNET_RPC?: string;
  readonly VITE_ARC_MAINNET_EXPLORER?: string;
  readonly VITE_ARC_CHAIN_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
