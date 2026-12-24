import "@/polyfills";
import { Suspense, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/hooks/useAuth";
import { WalletProvider } from "@/hooks/useWallet";
import { FavoritesProvider } from "@/hooks/useFavorites";
import { ThemeProvider } from "@/hooks/useTheme";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { GlobalSeo } from "@/components/GlobalSeo";
import { RouteFallback } from "@/components/RouteFallback";
import { Web3Provider } from "@/components/Web3Provider";

/**
 * Everything that used to wrap the routes in main.tsx and App.tsx, in the same
 * order. It is loaded in the browser only (see src/routes/__root.tsx) because
 * the wallet setup in Web3Provider needs a browser to start.
 */
export default function AppProviders({ children, queryClient }: { children: ReactNode; queryClient: QueryClient }) {
  return (
    <ThemeProvider>
      <Web3Provider queryClient={queryClient}>
        <ErrorBoundary>
          <TooltipProvider>
            <Toaster />
            <Sonner />
            <GlobalSeo />
            <AuthProvider>
              <WalletProvider>
                <FavoritesProvider>
                  <Suspense fallback={<RouteFallback />}>{children}</Suspense>
                </FavoritesProvider>
              </WalletProvider>
            </AuthProvider>
          </TooltipProvider>
        </ErrorBoundary>
      </Web3Provider>
    </ThemeProvider>
  );
}
