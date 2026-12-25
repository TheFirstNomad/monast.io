import { lazy, Suspense, useEffect, type ComponentType, type ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import {
  ClientOnly,
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import appCss from "../styles.css?url";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { SSR_STUB } from "@/lib/ssrStub";
import { RouteFallback } from "@/components/RouteFallback";
import { SITE_DESCRIPTION, SITE_SHARE_IMAGE, SITE_TITLE } from "@/lib/siteMetadata";
import { pageMetaFor, SITE_ORIGIN } from "@/lib/pageMeta";

// ported from main.tsx / App.tsx: ThemeProvider, Web3Provider, ErrorBoundary,
// TooltipProvider, toasters, GlobalSeo, AuthProvider, WalletProvider and
// FavoritesProvider live in AppProviders, which only loads in the browser.
const AppProviders = lazy<ComponentType<{ children: ReactNode; queryClient: QueryClient }>>(async () =>
  import.meta.env.SSR ? SSR_STUB : await import("@/components/AppProviders"),
);
const NotFound = lazy<ComponentType>(async () =>
  import.meta.env.SSR ? SSR_STUB : await import("@/pages/NotFound"),
);

// Security hardening: small XSS blast radius without breaking React, Reown/WalletConnect, the backend, or Circle Arc
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "upgrade-insecure-requests",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https: blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "worker-src 'self' blob:",
  "frame-src 'self' https: blob:",
  "connect-src 'self' https: wss: data: blob:",
  "manifest-src 'self'",
].join("; ");

// Applies the saved theme before first paint (same key ThemeProvider uses; light by default).
const THEME_BOOTSTRAP = `try{document.documentElement.classList.toggle("dark",localStorage.getItem("monast-theme")==="dark")}catch(e){}`;

const SHARE_IMAGE_ALT = "Official Monast emblem and name";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: ({ matches }) => {
    // Public pages get their own title, description and canonical link in the
    // server HTML (see src/lib/pageMeta.ts); every other path keeps the site defaults.
    const page = pageMetaFor(matches[matches.length - 1]?.pathname ?? "/");
    const title = page?.title ?? SITE_TITLE;
    const description = page?.description ?? SITE_DESCRIPTION;
    const url = page ? `${SITE_ORIGIN}${page.path}` : undefined;
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1.0" },
        { httpEquiv: "Content-Security-Policy", content: CONTENT_SECURITY_POLICY },
        { name: "referrer", content: "strict-origin-when-cross-origin" },
        { title },
        { name: "description", content: description },
        { name: "author", content: "monast.io" },
        { property: "og:type", content: "website" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        ...(url ? [{ property: "og:url", content: url }] : []),
        { property: "og:image", content: SITE_SHARE_IMAGE },
        { property: "og:image:width", content: "1200" },
        { property: "og:image:height", content: "630" },
        { property: "og:image:alt", content: SHARE_IMAGE_ALT },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: SITE_SHARE_IMAGE },
        { name: "twitter:image:alt", content: SHARE_IMAGE_ALT },
        { name: "theme-color", content: "#0B0D10" },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "icon", type: "image/png", href: "/favicon.png" },
        ...(url ? [{ rel: "canonical", href: url }] : []),
      ],
      scripts: [{ children: THEME_BOOTSTRAP }],
    };
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFound,
  errorComponent: RootError,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  return (
    <ClientOnly fallback={<RouteFallback />}>
      <Suspense fallback={<RouteFallback />}>
        <AppProviders queryClient={queryClient}>
          <Outlet />
        </AppProviders>
      </Suspense>
    </ClientOnly>
  );
}

function RootError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();

  useEffect(() => {
    console.error(error);
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md w-full bg-card border border-border rounded-xl p-6 text-center">
        <h1 className="text-lg font-bold text-foreground mb-2">This page didn't load</h1>
        <p className="text-sm text-muted-foreground mb-6">
          Something interrupted this page. Your account and escrows are unaffected.
        </p>
        <div className="flex gap-2 justify-center">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex h-10 items-center justify-center rounded-md border border-input bg-background px-4 text-sm font-medium text-foreground hover:bg-accent hover:text-accent-foreground"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}
