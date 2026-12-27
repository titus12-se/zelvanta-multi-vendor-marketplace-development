import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GET as getHealth } from "../src/app/api/health/route";
import { GET as getAvailability } from "../src/app/api/payments/availability/route";
import { GET as getWishlist, POST as postWishlist } from "../src/app/api/wishlist/route";
import { GET as getSellerProducts, POST as postSellerProducts } from "../src/app/api/seller/products/route";
import { POST as applySeller } from "../src/app/api/sellers/apply/route";
import { POST as postCheckout } from "../src/app/api/checkout/route";
import { POST as postIpn } from "../src/app/api/payments/pesapal/ipn/route";

function postReq(path: string, body: unknown, ip: string) {
  return new Request(`https://zelvanta.ug${path}`, {
    method: "POST",
    headers: {
      host: "zelvanta.ug",
      origin: "https://zelvanta.ug",
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

describe("API route authorization and fail-safe checks", () => {
  it("reports unconfigured database honestly with HTTP 503", async () => {
    const prevUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const res = await getHealth();
      assert.equal(res.status, 503);
      const body = (await res.json()) as { ok: boolean; database: string };
      assert.equal(body.ok, false);
    } finally {
      if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
    }
  });

  it("disables online payment methods when Pesapal credentials are unset", async () => {
    const prev = process.env.PESAPAL_CONSUMER_KEY;
    delete process.env.PESAPAL_CONSUMER_KEY;
    try {
      const res = await getAvailability();
      assert.equal(res.status, 200);
      const body = (await res.json()) as { online: boolean; cashOnDelivery: boolean; providers: string[] };
      assert.equal(body.cashOnDelivery, true);
      assert.equal(body.online, false);
      assert.deepEqual(body.providers, []);
    } finally {
      if (prev !== undefined) process.env.PESAPAL_CONSUMER_KEY = prev;
    }
  });

  it("blocks unauthenticated access to protected marketplace endpoints", async () => {
    assert.equal((await getWishlist()).status, 401);
    assert.equal(
      (await postWishlist(postReq("/api/wishlist", { productId: "11111111-1111-1111-1111-111111111111" }, "203.0.113.10"))).status,
      401
    );
    assert.equal((await getSellerProducts()).status, 401);
    assert.equal((await postSellerProducts(postReq("/api/seller/products", {}, "203.0.113.11"))).status, 401);
    assert.equal((await applySeller(postReq("/api/sellers/apply", {}, "203.0.113.12"))).status, 401);
    assert.equal((await postCheckout(postReq("/api/checkout", {}, "203.0.113.13"))).status, 401);
  });

  it("rejects malformed Pesapal IPN payloads with HTTP 400", async () => {
    const res = await postIpn(
      new Request("https://zelvanta.ug/api/payments/pesapal/ipn", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.14" },
        body: JSON.stringify({}),
      })
    );
    assert.equal(res.status, 400);
  });
});
