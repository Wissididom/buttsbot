import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import express from "express";
import { authCallback, streamerAuth } from "../src/auth.js";

const REDIRECT_URI = "https://example.com/auth-callback?a=1&b=2";
const realFetch = globalThis.fetch;
let server;
let url;
let tokenRequests;

before(async () => {
  process.env.TWITCH_CLIENT_ID = "client";
  process.env.TWITCH_CLIENT_SECRET = "secret";
  process.env.TWITCH_REDIRECT_URI = REDIRECT_URI;
  globalThis.fetch = async (target) => {
    if (String(target).startsWith("https://id.twitch.tv/oauth2/token")) {
      tokenRequests++;
      return Response.json({ access_token: "token", scope: ["channel:bot"] });
    }
    return Response.json({
      data: [{ id: "1", login: "someone", display_name: "Someone" }],
    });
  };
  const app = express();
  app.get("/login", (req, res) => streamerAuth(res, "client", REDIRECT_URI));
  app.get("/auth-callback", authCallback);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

beforeEach(() => {
  tokenRequests = 0;
});

async function login() {
  const res = await realFetch(`${url}/login`, { redirect: "manual" });
  return {
    location: new URL(res.headers.get("location")),
    setCookie: res.headers.get("set-cookie"),
  };
}

test("redirects to Twitch with an encoded redirect URI and a state", async () => {
  const { location, setCookie } = await login();
  assert.equal(location.origin, "https://id.twitch.tv");
  assert.equal(location.searchParams.get("redirect_uri"), REDIRECT_URI);
  assert.equal(location.searchParams.get("scope"), "channel:bot");
  assert.match(location.searchParams.get("state"), /^[0-9a-f]{32}$/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
});

test("accepts a callback from the browser that started the login", async () => {
  const { location, setCookie } = await login();
  const state = location.searchParams.get("state");
  const res = await realFetch(`${url}/auth-callback?code=abc&state=${state}`, {
    headers: { Cookie: `other=1; ${setCookie.split(";")[0]}` },
  });
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "Got Tokens for Streamer Someone");
});

test("rejects a callback with a missing or wrong state", async () => {
  const { location, setCookie } = await login();
  const state = location.searchParams.get("state");
  const Cookie = setCookie.split(";")[0];
  for (const [query, headers] of [
    ["code=abc", {}],
    ["code=abc", { Cookie }],
    ["code=abc&state=wrong", { Cookie }],
    [`code=abc&state=${state}`, {}],
    ["code=abc&state=", { Cookie: "oauth_state=" }],
  ]) {
    const res = await realFetch(`${url}/auth-callback?${query}`, { headers });
    assert.equal(res.status, 403);
  }
  assert.equal(tokenRequests, 0);
});
