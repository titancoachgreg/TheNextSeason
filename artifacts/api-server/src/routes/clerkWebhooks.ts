import express, { Router, type IRouter, type ErrorRequestHandler } from "express";
import { verifyWebhook } from "@clerk/express/webhooks";
import { requestExternalAccountDeletion } from "../lib/accountDeletion";

export function createClerkWebhooksRouter(
  getSigningSecret: () => string | undefined = () => process.env.CLERK_WEBHOOK_SIGNING_SECRET,
): IRouter {
  const router: IRouter = Router();

  // Mounted before JSON parsing and Clerk session middleware. Authentication is
  // Svix's signed raw payload, not a browser session or a caller-supplied user ID.
  router.post("/webhooks/clerk", express.raw({ type: "application/json", limit: "256kb" }), async (req, res): Promise<void> => {
    const signingSecret = getSigningSecret();
    if (!signingSecret) {
      req.log.error("Clerk webhook signing secret is not configured");
      res.status(503).json({ error: "Webhook is not configured" });
      return;
    }
    let event;
    try {
      if (!Buffer.isBuffer(req.body)) throw new Error("Expected raw JSON");
      event = await verifyWebhook(req, { signingSecret });
      if (!event || typeof event.type !== "string") throw new Error("Expected event type");
    } catch {
      res.status(400).json({ error: "Invalid webhook signature or payload" });
      return;
    }
    if (event.type !== "user.deleted") {
      res.sendStatus(204);
      return;
    }
    if (!event.data || event.data.deleted !== true || typeof event.data.id !== "string" || !/^user_[\w-]+$/.test(event.data.id)) {
      res.status(400).json({ error: "Invalid deleted user" });
      return;
    }
    // The durable transaction must commit before acknowledging delivery. Errors
    // reach the normal 500 handler so Clerk retries; no storage I/O on this path.
    await requestExternalAccountDeletion(event.data.id);
    res.sendStatus(204);
  });
  const bodyLimitError: ErrorRequestHandler = (error, _req, res, next) => {
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "Webhook payload is too large" });
      return;
    }
    next(error);
  };
  router.use(bodyLimitError);
  return router;
}

export default createClerkWebhooksRouter();
