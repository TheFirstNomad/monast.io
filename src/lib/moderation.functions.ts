import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { takeDownListing } from "./moderation.server";

/** Moderator takedown: removes a listing and hides its photos. The caller's session is verified on the server. */
export const moderateTakedown = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ adId: z.string().min(1).max(64), accessToken: z.string().min(1).max(8192) }).parse(d))
  .handler(async ({ data }) => takeDownListing(data.adId, data.accessToken));
