/**
 * Integration tests against a real PostgreSQL database.
 * Run with TEST_DATABASE_URL pointing at a disposable database that has the migrations
 * applied (CI does this). Skipped otherwise.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("with a real database", async () => {
  const { db } = await import("./db.js");
  const { createApp } = await import("./app.js");
  const { JobWorker } = await import("./services/jobQueue.js");
  const { decryptSecret } = await import("./crypto.js");

  let server: Server;
  let baseUrl: string;

  async function reset() {
    await db.$executeRawUnsafe(`TRUNCATE "IndexJob", "Analysis", "RepoIndex", "Repository", "User" CASCADE`);
  }

  beforeAll(async () => {
    await reset();
    server = createApp().listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    await reset();
    await db.$disconnect();
  });

  async function call(path: string, init: { method?: string; body?: unknown; cookie?: string; csrf?: boolean } = {}) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (init.cookie) headers.Cookie = init.cookie;
    if (init.csrf !== false) headers["X-Requested-With"] = "repo-doctor";
    const response = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, setCookie: response.headers.get("set-cookie") };
  }

  describe("cookie sessions", () => {
    let cookie = "";

    it("registers with an httpOnly session cookie and no token in the body", async () => {
      const res = await call("/auth/register", { body: { email: "Dev@Example.com", password: "correct horse 1" } });
      expect(res.status).toBe(201);
      expect(res.body.token).toBeUndefined();
      expect(res.body.user).toMatchObject({ email: "dev@example.com", hasGithubToken: false });
      expect(res.setCookie).toMatch(/rd_session=.+; .*HttpOnly/i);
      expect(res.setCookie).toMatch(/SameSite=Lax/i);
      cookie = res.setCookie!.split(";")[0];
    });

    it("rejects a duplicate email with 409", async () => {
      const res = await call("/auth/register", { body: { email: "dev@example.com", password: "another pass 2" } });
      expect(res.status).toBe(409);
    });

    it("authenticates reads with the cookie", async () => {
      const res = await call("/auth/me", { cookie });
      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe("dev@example.com");
    });

    it("blocks cookie-authenticated writes without the CSRF header", async () => {
      expect((await call("/repositories", { body: { url: "https://github.com/a/b" }, cookie, csrf: false })).status).toBe(403);
      expect((await call("/auth/logout", { method: "POST", cookie, csrf: false })).status).toBe(403);
    });

    it("rejects a wrong password and issues bearer tokens only on request", async () => {
      expect((await call("/auth/login", { body: { email: "dev@example.com", password: "wrong password" } })).status).toBe(401);
      const res = await call("/auth/login", { body: { email: "dev@example.com", password: "correct horse 1", issueToken: true } });
      expect(res.status).toBe(200);
      expect(typeof res.body.token).toBe("string");
    });

    it("stores the GitHub token encrypted and verified", async () => {
      const realFetch = globalThis.fetch;
      const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
        String(input).startsWith("https://api.github.com/")
          ? Promise.resolve(new Response(JSON.stringify({ login: "octocat" }), { status: 200 }))
          : realFetch(input, init)
      );
      try {
        const token = "ghp_exampleexampleexampleexample1234";
        const res = await call("/auth/github-token", { method: "PUT", body: { token }, cookie });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ githubLogin: "octocat", user: { hasGithubToken: true } });

        const row = await db.user.findUniqueOrThrow({ where: { email: "dev@example.com" } });
        expect(row.githubTokenEnc).not.toContain(token);
        expect(decryptSecret(row.githubTokenEnc!)).toBe(token);
      } finally {
        spy.mockRestore();
      }
    });

    it("clears the cookie on logout", async () => {
      const res = await call("/auth/logout", { method: "POST", cookie });
      expect(res.status).toBe(204);
      expect(res.setCookie).toMatch(/rd_session=;/);
    });
  });

  describe("job queue", () => {
    let repositoryId = "";

    beforeEach(async () => {
      await db.indexJob.deleteMany();
      const user = await db.user.upsert({
        where: { email: "queue@example.com" },
        update: {},
        create: { email: "queue@example.com", name: "Queue", passwordHash: "x" }
      });
      const repo = await db.repository.upsert({
        where: { ownerId_url: { ownerId: user.id, url: "https://github.com/acme/queue" } },
        update: {},
        create: { ownerId: user.id, url: "https://github.com/acme/queue", name: "acme/queue" }
      });
      repositoryId = repo.id;
    });

    it("never hands the same job to two workers", async () => {
      await db.indexJob.createMany({ data: Array.from({ length: 3 }, () => ({ repositoryId, status: "queued" as const })) });
      const workers = Array.from({ length: 4 }, () => new JobWorker(async () => undefined));

      const claims = await Promise.all(workers.flatMap((w) => [w.claim(), w.claim()]));
      const claimed = claims.filter(Boolean).map((job) => job!.id);

      expect(claimed).toHaveLength(3);
      expect(new Set(claimed).size).toBe(3);
      const rows = await db.indexJob.findMany();
      expect(rows.every((row) => row.status === "fetching" && row.attempts === 1 && row.lockedBy)).toBe(true);
    });

    it("re-queues jobs whose worker died, then fails them after max attempts", async () => {
      const stale = new Date(Date.now() - 10 * 60 * 1000);
      const retry = await db.indexJob.create({ data: { repositoryId, status: "scoring", attempts: 1, lockedAt: stale, lockedBy: "dead" } });
      const giveUp = await db.indexJob.create({ data: { repositoryId, status: "fetching", attempts: 3, lockedAt: stale, lockedBy: "dead" } });
      const healthy = await db.indexJob.create({ data: { repositoryId, status: "fetching", attempts: 1, lockedAt: new Date(), lockedBy: "alive" } });

      await new JobWorker(async () => undefined, { maxAttempts: 3 }).reapStaleJobs();

      expect((await db.indexJob.findUniqueOrThrow({ where: { id: retry.id } })).status).toBe("queued");
      const failed = await db.indexJob.findUniqueOrThrow({ where: { id: giveUp.id } });
      expect(failed.status).toBe("failed");
      expect(failed.error).toMatch(/retried too many times/);
      expect((await db.indexJob.findUniqueOrThrow({ where: { id: healthy.id } })).status).toBe("fetching");
    });

    it("runs claimed jobs through the handler and releases the lease", async () => {
      const job = await db.indexJob.create({ data: { repositoryId, status: "queued" } });
      const seen: string[] = [];
      const worker = new JobWorker(async (claimed) => {
        seen.push(claimed.id);
        await db.indexJob.update({ where: { id: claimed.id }, data: { status: "ready" } });
      });

      await worker.tick();
      await vi.waitFor(async () => {
        const row = await db.indexJob.findUniqueOrThrow({ where: { id: job.id } });
        expect(row.status).toBe("ready");
        expect(row.lockedBy).toBeNull();
      });
      expect(seen).toEqual([job.id]);
    });

    it("marks a job failed when its handler throws before recording anything", async () => {
      const job = await db.indexJob.create({ data: { repositoryId, status: "queued" } });
      const worker = new JobWorker(async () => {
        throw new Error("repository row vanished");
      });

      await worker.tick();
      await vi.waitFor(async () => {
        const row = await db.indexJob.findUniqueOrThrow({ where: { id: job.id } });
        expect(row.status).toBe("failed");
        expect(row.error).toMatch(/failed unexpectedly/);
        expect(row.lockedBy).toBeNull();
      });
    });

    it("recovers an active job that lost its lease without recording an outcome", async () => {
      const job = await db.indexJob.create({ data: { repositoryId, status: "fetching", attempts: 1, lockedAt: null, lockedBy: null } });
      // Age it past the lease timeout; updatedAt is maintained by Prisma, so set it in SQL.
      await db.$executeRaw`UPDATE "IndexJob" SET "updatedAt" = (now() AT TIME ZONE 'UTC') - interval '10 minutes' WHERE id = ${job.id}`;

      await new JobWorker(async () => undefined, { maxAttempts: 3 }).reapStaleJobs();

      expect((await db.indexJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("queued");
    });

    it("keeps to its concurrency limit when ticks overlap", async () => {
      await db.indexJob.createMany({ data: Array.from({ length: 5 }, () => ({ repositoryId, status: "queued" as const })) });
      let active = 0;
      let peak = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const worker = new JobWorker(
        async () => {
          active++;
          peak = Math.max(peak, active);
          await gate;
          active--;
        },
        { concurrency: 2 }
      );

      await Promise.all([worker.tick(), worker.tick(), worker.tick()]);
      await vi.waitFor(() => expect(active).toBe(2));
      expect(await db.indexJob.count({ where: { status: "fetching" } })).toBe(2);
      release();
      worker.stop();
      expect(peak).toBe(2);
    });
  });
});
