import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SessionConfigurationError,
  createSessionToken,
  getPublicSiteOrigin,
  getSessionSecret,
  hashPassword,
  isAdminEmail,
  verifyPassword,
  verifySessionToken,
} from "../src/lib/auth";
import {
  cleanText,
  isSafeImageUrl,
  rateLimitRequest,
  readJson,
  requestSecurity,
} from "../src/lib/security";

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("password hashing", () => {
  it("hashes and verifies a valid password using scrypt with random salt", async () => {
    const hashA = await hashPassword("correct-horse-battery-staple");
    const hashB = await hashPassword("correct-horse-battery-staple");
    assert.ok(hashA.startsWith("scrypt:"));
    assert.notEqual(hashA, hashB);
    assert.equal(await verifyPassword("correct-horse-battery-staple", hashA), true);
    assert.equal(await verifyPassword("wrong-password", hashA), false);
    assert.equal(await verifyPassword("", hashA), false);
  });

  it("rejects malformed password hashes safely", async () => {
    assert.equal(await verifyPassword("password123", "preview-account-login-disabled"), false);
    assert.equal(await verifyPassword("password123", "scrypt:short:deadbeef"), false);
    assert.equal(await verifyPassword("password123", "bcrypt:$2b$10$abc"), false);
  });
});

describe("session secret and token integrity", () => {
  const validUserId = "11111111-2222-3333-4444-555555555555";

  it("requires a 32+ character SESSION_SECRET in production", () => {
    withEnv({ NODE_ENV: "production", SESSION_SECRET: undefined }, () => {
      assert.throws(() => getSessionSecret(), SessionConfigurationError);
    });
    withEnv({ NODE_ENV: "production", SESSION_SECRET: "too-short-secret" }, () => {
      assert.throws(() => getSessionSecret(), SessionConfigurationError);
    });
    const strong = "a".repeat(32);
    withEnv({ NODE_ENV: "production", SESSION_SECRET: strong }, () => {
      assert.equal(getSessionSecret(), strong);
    });
  });

  it("generates a high-entropy random secret in development instead of a hardcoded literal", () => {
    withEnv({ NODE_ENV: "development", SESSION_SECRET: undefined }, () => {
      const secret = getSessionSecret();
      assert.ok(secret.length >= 64);
      assert.notEqual(secret, "local-development-only-change-before-deployment");
    });
  });

  it("creates, verifies, rejects tampering, and enforces expiration", () => {
    withEnv({ NODE_ENV: "production", SESSION_SECRET: "s".repeat(48) }, () => {
      const now = 1_700_000_000;
      const token = createSessionToken(validUserId, now);
      const valid = verifySessionToken(token, now + 10);
      assert.ok(valid);
      assert.equal(valid.userId, validUserId);

      // Expired token rejected
      assert.equal(verifySessionToken(token, now + 60 * 60 * 24 * 8), null);

      // Tampered payload rejected
      const [payload, sig] = token.split(".");
      const forgedPayload = Buffer.from(
        JSON.stringify({ sub: "99999999-2222-3333-4444-555555555555", iat: now, exp: now + 3600 })
      ).toString("base64url");
      assert.equal(verifySessionToken(`${forgedPayload}.${sig}`, now), null);

      // Extra segment rejected
      assert.equal(verifySessionToken(`${payload}.${sig}.extra`, now), null);

      // Non-UUID subject rejected on creation
      assert.throws(() => createSessionToken("not-a-uuid", now));
    });
  });
});

describe("authorization helpers", () => {
  it("matches admin allowlist case-insensitively and denies when empty", () => {
    withEnv({ ZELVANTA_ADMIN_EMAILS: " Admin@Zelvanta.com , ops@zelvanta.com " }, () => {
      assert.equal(isAdminEmail("admin@zelvanta.com"), true);
      assert.equal(isAdminEmail("OPS@ZELVANTA.COM"), true);
      assert.equal(isAdminEmail("buyer@zelvanta.com"), false);
    });
    withEnv({ ZELVANTA_ADMIN_EMAILS: "" }, () => {
      assert.equal(isAdminEmail("admin@zelvanta.com"), false);
    });
  });

  it("prefers NEXT_PUBLIC_SITE_URL over untrusted request host when configured", () => {
    withEnv({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://zelvanta.ug/app" }, () => {
      assert.equal(getPublicSiteOrigin("https://spoofed.example/api/auth/register"), "https://zelvanta.ug");
    });
  });
});

describe("CSRF, rate limiting, and URL validation", () => {
  it("accepts same-origin and x-forwarded-host matches, rejects cross-origin and missing Origin POSTs", () => {
    const sameOrigin = new Request("http://127.0.0.1:3000/api/auth/login", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "x-forwarded-for": "10.0.1.1" },
    });
    assert.equal(requestSecurity(sameOrigin, 5), null);

    const proxied = new Request("http://127.0.0.1:3000/api/auth/login", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        "x-forwarded-host": "zelvanta.ug",
        origin: "https://zelvanta.ug",
        "x-forwarded-for": "10.0.1.2",
      },
    });
    assert.equal(requestSecurity(proxied, 5), null);

    const crossOrigin = new Request("https://zelvanta.ug/api/auth/login", {
      method: "POST",
      headers: { host: "zelvanta.ug", origin: "https://evil.example", "x-forwarded-for": "10.0.1.3" },
    });
    assert.equal(requestSecurity(crossOrigin, 5)?.status, 403);

    const missingOrigin = new Request("https://zelvanta.ug/api/checkout", {
      method: "POST",
      headers: { host: "zelvanta.ug", "x-forwarded-for": "10.0.1.4" },
    });
    assert.equal(requestSecurity(missingOrigin, 5)?.status, 403);
  });

  it("enforces IP rate limits cleanly", () => {
    const makeReq = () =>
      new Request("https://zelvanta.ug/api/test-rate-limit", {
        method: "GET",
        headers: { "x-forwarded-for": "198.51.100.77" },
      });
    assert.equal(rateLimitRequest(makeReq(), 2, 60_000), null);
    assert.equal(rateLimitRequest(makeReq(), 2, 60_000), null);
    assert.equal(rateLimitRequest(makeReq(), 2, 60_000)?.status, 429);
  });

  it("blocks private, loopback, metadata, non-HTTPS, and credentialed image URLs", () => {
    assert.equal(isSafeImageUrl("https://images.unsplash.com/photo-123.jpg"), true);
    assert.equal(isSafeImageUrl("http://images.unsplash.com/photo-123.jpg"), false);
    assert.equal(isSafeImageUrl("javascript:alert(1)"), false);
    assert.equal(isSafeImageUrl("data:image/svg+xml,<svg/>"), false);
    assert.equal(isSafeImageUrl("https://localhost/img.png"), false);
    assert.equal(isSafeImageUrl("https://127.0.0.1/img.png"), false);
    assert.equal(isSafeImageUrl("https://169.254.169.254/latest/meta-data/"), false);
    assert.equal(isSafeImageUrl("https://10.0.0.1/internal.png"), false);
    assert.equal(isSafeImageUrl("https://192.168.1.5/internal.png"), false);
    assert.equal(isSafeImageUrl("https://172.16.0.9/internal.png"), false);
    assert.equal(isSafeImageUrl("https://user:pass@cdn.example.com/a.png"), false);
  });

  it("sanitizes control characters and enforces JSON body size limits", async () => {
    assert.equal(cleanText("hello\u0000\u0007 world  ", 20), "hello world");
    assert.equal(cleanText("a".repeat(50), 10).length, 10);

    const oversized = new Request("https://zelvanta.ug/api/test", {
      method: "POST",
      body: JSON.stringify({ data: "x".repeat(200) }),
    });
    assert.equal(await readJson(oversized, 50), null);

    const arrayBody = new Request("https://zelvanta.ug/api/test", {
      method: "POST",
      body: JSON.stringify([1, 2, 3]),
    });
    assert.equal(await readJson(arrayBody, 100), null);
  });
});
