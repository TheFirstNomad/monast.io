import { BrandLogo } from "@/components/BrandLogo";

/** Full-screen loading state shown while a page or the wallet libraries load. */
export const RouteFallback = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div role="status" aria-label="Loading Monast" className="animate-pulse">
      <BrandLogo size="lg" showName={false} />
    </div>
  </div>
);
