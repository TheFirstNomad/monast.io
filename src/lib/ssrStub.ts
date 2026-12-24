import type { ComponentType } from "react";

/**
 * Stand-in module used on the server for screens that only run in the browser.
 * Pages and the wallet providers pull in wallet libraries that cannot be
 * bundled for the server, so the server build swaps them for this empty
 * component. It is never shown: the app shell renders pages in the browser only.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SSR_STUB: { default: ComponentType<any> } = { default: () => null };
