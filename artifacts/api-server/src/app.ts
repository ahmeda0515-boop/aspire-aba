import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./middlewares/clerkProxyMiddleware";
import router from "./routes";
import { logger } from "./lib/logger";
import { resolveClerkConfig } from "./lib/clerkConfig";

const app: Express = express();

// Structured request logging
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// Clerk proxy MUST come before body parsers (streams raw bytes)
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

app.use(cors({ credentials: true, origin: true }));
// Logo uploads are sent as base64 JSON; 2 MB image ≈ 2.75 MB base64 — allow 4 MB to be safe
app.use(express.json({ limit: "4mb" }));
app.use(express.urlencoded({ extended: true, limit: "4mb" }));

app.use(
  clerkMiddleware((req) => {
    const clerk = resolveClerkConfig();
    return {
      publishableKey:
        clerk.source === "external"
          ? clerk.publishableKey
          : publishableKeyFromHost(
              getClerkProxyHost(req) ?? "",
              clerk.publishableKey,
            ),
      secretKey: clerk.secretKey,
    };
  }),
);

app.use("/api", router);

export default app;
