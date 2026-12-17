import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, mock, test } from "node:test";

// Has to be set before importing the app, so that the real .env is not used
Object.assign(process.env, {
  DOTENV_CONFIG_PATH: "/dev/null",
  TWITCH_CLIENT_ID: "client",
  TWITCH_CLIENT_SECRET: "secret",
  SENDER_ID: "1",
  EVENTSUB_SECRET: "TestSecret",
  FOR_SOURCE_ONLY: "true",
  IGNORE_REGEX: "^!\\w+",
  IGNORE_NON_SOURCE: "true",
  BUTTIFY_WORD: "duck",
  BUTTIFY_FREQUENCY: "",
  BUTTIFY_RATE: "",
});

const realFetch = globalThis.fetch;
let server;
let url;
let sent; // Messages the bot successfully sent to chat
let tokenRequests;
let tokenStatus;
let chatStatuses; // Statuses for the next chat requests, 200 if empty
let nextId = 0;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

async function fakeTwitch(input, init) {
  const target = String(input);
  if (target.startsWith("https://id.twitch.tv/oauth2/token")) {
    tokenRequests++;
    return json({ access_token: "token", expires_in: 3600 }, tokenStatus);
  }
  if (target.startsWith("https://api.twitch.tv/helix/users")) {
    return json({
      data: [{ id: "1", login: "buttsbot", display_name: "ButtsBot" }],
    });
  }
  if (target === "https://api.twitch.tv/helix/chat/messages") {
    const status = chatStatuses.shift() ?? 200;
    if (status === 200) sent.push(JSON.parse(init.body).message);
    return json({}, status);
  }
  throw new Error(`Unexpected request: ${target}`);
}

function chat(text, event = {}) {
  return {
    subscription: { type: "channel.chat.message" },
    event: {
      broadcaster_user_id: "9",
      chatter_user_id: "5",
      message: { text },
      ...event,
    },
  };
}

async function post(payload, options = {}) {
  const body = JSON.stringify(payload);
  const id = options.id ?? `message-${nextId++}`;
  const timestamp = options.timestamp ?? new Date().toISOString();
  const hmac = crypto
    .createHmac("sha256", "TestSecret")
    .update(id + timestamp + body)
    .digest("hex");
  const headers = {
    "Content-Type": "application/json",
    "Twitch-Eventsub-Message-Id": id,
    "Twitch-Eventsub-Message-Timestamp": timestamp,
    "Twitch-Eventsub-Message-Type": options.type ?? "notification",
  };
  const signature =
    options.signature === undefined ? `sha256=${hmac}` : options.signature;
  if (signature !== null) {
    headers["Twitch-Eventsub-Message-Signature"] = signature;
  }
  const res = await realFetch(url, { method: "POST", headers, body });
  const result = { status: res.status, text: await res.text() };
  // Notifications are processed after responding, so let that finish
  await new Promise((resolve) => setTimeout(resolve, 30));
  return result;
}

let logError;

before(async () => {
  globalThis.fetch = fakeTwitch;
  mock.method(console, "log", () => {});
  logError = mock.method(console, "error", () => {});
  const { app } = await import("../src/index.js");
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${server.address().port}/`;
});

after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

beforeEach(() => {
  sent = [];
  chatStatuses = [];
  tokenRequests = 0;
  tokenStatus = 200;
  logError.mock.resetCalls();
  // Never buttify by chance, tests that need it override this
  mock.method(Math, "random", () => 0.999);
});

// Has to run first, while no token is cached yet
test("survives a failed token request and recovers", async () => {
  tokenStatus = 500;
  assert.equal((await post(chat("buttsbot yes"))).status, 204);
  assert.deepEqual(sent, []);
  assert.equal(logError.mock.callCount(), 1);
  tokenStatus = 200;
  await post(chat("buttsbot yes"));
  assert.deepEqual(sent, ["☺️"]);
});

test("rejects missing, short and wrong signatures", async () => {
  for (const signature of [null, "abc", `sha256=${"0".repeat(64)}`]) {
    const { status } = await post(chat("buttsbot yes"), { signature });
    assert.equal(status, 403);
  }
  assert.deepEqual(sent, []);
});

test("rejects requests without any headers or body", async () => {
  assert.equal((await realFetch(url, { method: "POST" })).status, 403);
});

test("rejects old and invalid timestamps", async () => {
  const old = new Date(Date.now() - 11 * 60 * 1000).toISOString();
  for (const timestamp of [old, "invalid"]) {
    const { status } = await post(chat("buttsbot yes"), { timestamp });
    assert.equal(status, 403);
  }
  assert.deepEqual(sent, []);
});

test("accepts timestamps with nanoseconds", async () => {
  const timestamp = new Date().toISOString().replace("Z", "123456Z");
  assert.equal((await post(chat("hi"), { timestamp })).status, 204);
});

test("answers the verification challenge", async () => {
  const result = await post(
    { challenge: "abc", subscription: {} },
    { type: "webhook_callback_verification" },
  );
  assert.deepEqual(result, { status: 200, text: "abc" });
});

test("sends only one response if multiple keywords match", async () => {
  const { status } = await post(chat("ButtsBot yes please"));
  assert.equal(status, 204);
  assert.deepEqual(sent, ["☺️"]);
  assert.equal(logError.mock.callCount(), 0);
});

test("processes a repeated message only once", async () => {
  await post(chat("buttsbot why"), { id: "repeated" });
  const { status } = await post(chat("buttsbot why"), { id: "repeated" });
  assert.equal(status, 204);
  assert.deepEqual(sent, ["🥴"]);
});

test("ignores its own messages", async () => {
  await post(chat("buttsbot yes", { chatter_user_id: "1" }));
  assert.deepEqual(sent, []);
});

test("ignores shared chat messages from other channels", async () => {
  await post(chat("buttsbot yes", { source_broadcaster_user_id: "8" }));
  assert.deepEqual(sent, []);
});

test("buttifies messages, except those matching IGNORE_REGEX", async () => {
  mock.method(Math, "random", () => 0);
  await post(chat("!hello"));
  assert.deepEqual(sent, []);
  await post(chat("hello"));
  assert.deepEqual(sent, ["duckduck"]);
});

test("gets a new token and retries once after a 401", async () => {
  chatStatuses = [401];
  await post(chat("buttsbot no"));
  assert.deepEqual(sent, ["☹️"]);
  assert.equal(tokenRequests, 1);
});
