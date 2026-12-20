import "dotenv/config";
import cors from "cors";
import express from "express";
import http from "http";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";

import { connectDB } from "./config/db.js";
import { closeSocket, initSocket } from "./config/socket.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import authRoutes from "./routes/authRoutes.js";
import internalRoutes from "./routes/internalRoutes.js";
import videoRoutes from "./routes/videoRoutes.js";
import { setPasswordResetMailer } from "./controllers/authController.js";
import { configurePasswordResetMailer } from "./services/mailer.js";
import { validateInternalSecret } from "./config/internalSecurity.js";
import { getAllowedOrigins, getRequestTimeoutMs, validateJwtSecret } from "./config/runtimeConfig.js";
import { reconcileOrphanJobUploads } from "./services/jobMedia.js";
import { reconcileOrphanLocalUploads } from "./middleware/upload.js";
import { requestLogger } from "./utils/logger.js";

// Stop before connecting to MongoDB or opening a listening socket.
validateInternalSecret();
validateJwtSecret();
const mailerEnabled = configurePasswordResetMailer(setPasswordResetMailer);
console.log(JSON.stringify({ event: "password_reset_mailer", enabled: mailerEnabled }));

const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  next();
});

const allowedOrigins = getAllowedOrigins();
app.use(cors({ origin: allowedOrigins, credentials: true }));
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0 || proxyHops > 5) throw new Error("Invalid TRUST_PROXY_HOPS");
app.set("trust proxy", proxyHops);
app.use(requestLogger);
app.use(cookieParser());

app.get("/api/health", (req, res) => res.json({ status: "ok" }));
app.get("/api/ready", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "not_ready", mongo: ready });
});
app.use("/api/auth", express.json({ limit: "16kb" }), authRoutes);
app.use("/api/videos", express.json({ limit: "16kb" }), videoRoutes);
app.use("/api/internal", internalRoutes);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
server.requestTimeout = getRequestTimeoutMs();
server.headersTimeout = 15000;
initSocket(server);

connectDB()
  .then(() => {
    reconcileOrphanJobUploads().catch((err) => console.error("Job media reconciliation failed:", err.message));
    reconcileOrphanLocalUploads().catch((err) => console.error("Local upload reconciliation failed:", err.message));
    server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
  })
  .catch((err) => {
    console.error("Failed to connect to MongoDB:", err);
    process.exit(1);
  });

async function shutdown(signal) {
  console.log(JSON.stringify({ event: "shutdown_started", signal }));
  const forceExit = setTimeout(() => process.exit(1), 15000);
  forceExit.unref();
  await closeSocket().catch(() => {});
  server.closeIdleConnections?.();
  server.close(async () => {
    await mongoose.disconnect().catch(() => {});
    clearTimeout(forceExit);
    console.log(JSON.stringify({ event: "shutdown_complete" }));
    process.exit(0);
  });
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
