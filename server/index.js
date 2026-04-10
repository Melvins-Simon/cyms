import "dotenv/config";
import express from "express";
import { createServer } from "http";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import { Server } from "socket.io";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

import authRoutes from "./routes/auth.js";
import materialsRoutes from "./routes/materials.js";
import vehiclesRoutes, { availabilityRouter } from "./routes/vehicles.js";
import ordersRoutes from "./routes/orders.js";
import paymentsRoutes from "./routes/payments.js";
import adminRoutes from "./routes/admin.js";
import registerHandlers from "./socket/handlers.js";

const app = express();
const server = createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_ORIGIN || "http://localhost:3000",
    credentials: true,
  },
});

// Make io accessible to route handlers
app.set("io", io);

// Core middleware
app.use(
  helmet({
    contentSecurityPolicy: process.env.NODE_ENV === "production",
  }),
);
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || "http://localhost:3000",
    credentials: true,
  }),
);
app.use(express.json());
app.use(cookieParser());

// Mount routes
app.use("/api/auth", authRoutes);
app.use("/api/materials", materialsRoutes);
app.use("/api/vehicles", vehiclesRoutes);
app.use("/api/drivers/availability", availabilityRouter);
app.use("/api/orders", ordersRoutes);
app.use("/api/payments", paymentsRoutes);
app.use("/api/admin", adminRoutes);

// Health check
app.get("/health", (_req, res) => res.json({ status: "ok" }));

// Expose public config to frontend (non-secret public keys only)
app.get("/api/config", (_req, res) => {
  res.json({ mapboxToken: process.env.MAPBOX_TOKEN || "" });
});

// Serve frontend static files from ../client
app.use(express.static(join(__dirname, "../client")));
// Serve public assets (fonts, images)
app.use("/public", express.static(join(__dirname, "../client/public")));

// Fallback: serve index.html for any non-API route (SPA-style)
app.get(/^(?!\/api).*/, (_req, res) => {
  res.sendFile(join(__dirname, "../client/index.html"));
});

// Wire Socket.io handlers
registerHandlers(io);

// Global error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  const message =
    process.env.NODE_ENV === "production" && status === 500
      ? "Internal server error"
      : err.message || "Internal server error";

  console.error(`[ERROR] ${req.method} ${req.path}:`, err);

  res.status(status).json({
    error: message,
    code: err.code || "INTERNAL_ERROR",
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(`\n🚀 CYMS server running`);
  console.log(`   API:      http://localhost:${PORT}/api`);
  console.log(`   Frontend: http://localhost:${PORT}\n`);
});

export { app, server, io };
