// server/__tests__/health.test.js
// Validates test scaffolding works by testing the health endpoint

import request from "supertest";
import { app, server } from "../index.js";

afterAll(() => server.close());

describe("GET /health", () => {
  it("returns 200 with { status: 'ok' }", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});
