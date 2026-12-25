import "./polyfills";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { parseSearchPlain, stringifySearchPlain } from "./lib/searchParams";

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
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

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Keep query values as plain text (page=2, never page="2").
    parseSearch: parseSearchPlain,
    stringifySearch: stringifySearchPlain,
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
  });

  return router;
};
