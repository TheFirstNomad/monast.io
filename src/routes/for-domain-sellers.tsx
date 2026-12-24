import { lazy, type ComponentType } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SSR_STUB } from "@/lib/ssrStub";

// The page loads in the browser only; wallet libraries cannot run on the server,
// so the server build gets an empty stand-in instead.
const ForDomainSellers = lazy<ComponentType>(async () =>
  import.meta.env.SSR ? SSR_STUB : await import("@/pages/ForDomainSellers"),
);

export const Route = createFileRoute("/for-domain-sellers")({
  component: ForDomainSellers,
});
