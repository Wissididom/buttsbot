import "dotenv/config";
import { getUser as getUserImpl, requestToken } from "./utils.js";
import { buttifiable, buttify } from "./buttify.js";
import crypto from "crypto";
import express from "express";
import { rateLimit } from "express-rate-limit";
import { fileURLToPath } from "url";
import helmet from "helmet";
import {
  authCallback,
  chatterAuth,
  streamerAndChatterAuth,
  streamerAuth,
} from "./auth.js";

export const app = express();

// Notification request headers
const TWITCH_MESSAGE_ID = "Twitch-Eventsub-Message-Id".toLowerCase();
const TWITCH_MESSAGE_TIMESTAMP =
  "Twitch-Eventsub-Message-Timestamp".toLowerCase();
const TWITCH_MESSAGE_SIGNATURE =
  "Twitch-Eventsub-Message-Signature".toLowerCase();
const MESSAGE_TYPE = "Twitch-Eventsub-Message-Type".toLowerCase();

// Notification message types
const MESSAGE_TYPE_VERIFICATION = "webhook_callback_verification";
const MESSAGE_TYPE_NOTIFICATION = "notification";
const MESSAGE_TYPE_REVOCATION = "revocation";

// Prepend this string to the HMAC that's created from the message
const HMAC_PREFIX = "sha256=";

// Twitch recommends rejecting messages that are older than 10 minutes
const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

// Get a new token slightly before the old one actually expires
const TOKEN_EXPIRY_MARGIN_SECONDS = 60;

// One response per message, the first match wins
const SPECIAL_RESPONSES = [
  { emoji: "☹️" /*frown*/, pattern: /\bno\b/ },
  { emoji: "☺️" /*smile*/, pattern: /\b(?:yes|yeah|yea)\b/ },
  { emoji: "🥴" /*weird*/, pattern: /\bwhy\b/ },
  { emoji: "😉" /*wink*/, pattern: /\b(?:please|pls|plz)\b/ },
];

const BUTTIFY_WORD = process.env.BUTTIFY_WORD?.trim() || "butt";
// On average, one in BUTTIFY_FREQUENCY messages gets buttified...
const BUTTIFY_FREQUENCY = numberFromEnv("BUTTIFY_FREQUENCY", 30);
// ...and one in BUTTIFY_RATE syllables of these messages gets replaced
const BUTTIFY_RATE = numberFromEnv("BUTTIFY_RATE", 10);

function numberFromEnv(name, defaultValue) {
  const value = process.env[name]?.trim();
  if (!value) return defaultValue;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1) {
    throw new Error(`${name} must be a number of at least 1, got "${value}"`);
  }
  return number;
}

let token = {
  access_token: null,
  expires_in: null,
  expires_at: 0,
  token_type: null,
  user: null,
};

async function sendMessage(broadcasterId, senderId, message) {
  let data = {
    broadcaster_id: broadcasterId,
    sender_id: senderId,
    message,
    for_source_only:
      process.env.FOR_SOURCE_ONLY?.trim()?.toLowerCase() == "true",
  };
  console.log(`sendMessage:${JSON.stringify(data)}`);
  let res = await postMessage(data);
  if (res.status == 401) {
    // Token was probably invalidated early, retry once with a new one
    token.expires_at = 0;
    res = await postMessage(data);
  }
  // 200 OK = Successfully sent the message
  // 400 Bad Request
  // 401 Unauthorized
  // 403 Forbidden = The sender is not permitted to send chat messages to the broadcaster’s chat room.
  // 422 = The message is too large
  console.log(`${senderId} - ${res.status}:\n${await res.text()}`);
  return res.ok;
}

async function postMessage(data) {
  await getToken(); // Make sure token is valid
  return await fetch("https://api.twitch.tv/helix/chat/messages", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      "Client-ID": process.env.TWITCH_CLIENT_ID,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
}

async function getUser(
  id,
  clientId = process.env.TWITCH_CLIENT_ID,
  accessToken = token.access_token,
) {
  return getUserImpl(id, clientId, accessToken);
}

async function getToken() {
  if (
    token.expires_at - TOKEN_EXPIRY_MARGIN_SECONDS >
    Math.floor(Date.now() / 1000)
  ) {
    return token; // Skip handling, token should still be valid
  }
  let clientCredentialsJson = await requestToken();
  let d = Math.floor(Date.now() / 1000) + clientCredentialsJson.expires_in;
  token = {
    access_token: clientCredentialsJson.access_token,
    expires_in: clientCredentialsJson.expires_in,
    expires_at: d,
    token_type: clientCredentialsJson.token_type,
    user: token.user
      ? token.user
      : await getUser(
          process.env.SENDER_ID,
          process.env.TWITCH_CLIENT_ID,
          clientCredentialsJson.access_token,
        ),
  };
  console.log("Got new token! Expires at:", new Date(d * 1000));
  return token;
}

const limiter = rateLimit();

app.use(helmet());

// Use the visitor's IP from X-Forwarded-For if the request comes from a local
// proxy like cloudflared, otherwise all visitors would share one rate limit
app.set("trust proxy", ["loopback", "uniquelocal"]);

app.use(
  express.raw({
    type: "application/json",
  }),
);

app.get("/", (req, res) => {
  res.send("buttsbot");
});

app.get("/streamer-auth", limiter, (req, res) => {
  streamerAuth(
    res,
    process.env.TWITCH_CLIENT_ID,
    process.env.TWITCH_REDIRECT_URI,
  );
});

app.get("/chatter-auth", limiter, (req, res) => {
  chatterAuth(
    res,
    process.env.TWITCH_CLIENT_ID,
    process.env.TWITCH_REDIRECT_URI,
  );
});

app.get("/streamer-and-chatter-auth", limiter, (req, res) => {
  streamerAndChatterAuth(
    res,
    process.env.TWITCH_CLIENT_ID,
    process.env.TWITCH_REDIRECT_URI,
  );
});

app.get("/auth-callback", limiter, authCallback);

app.post("/", (req, res) => {
  let secret = process.env.EVENTSUB_SECRET;
  // Headers and body can be undefined if the request isn't from Twitch
  let message = [
    req.headers[TWITCH_MESSAGE_ID],
    req.headers[TWITCH_MESSAGE_TIMESTAMP],
    req.body,
  ].join("");
  let hmac =
    HMAC_PREFIX +
    crypto.createHmac("sha256", secret).update(message).digest("hex");

  if (!verifyMessage(hmac, req.headers[TWITCH_MESSAGE_SIGNATURE])) {
    console.log("403 - Signatures didn't match.");
    res.sendStatus(403);
    return;
  }
  if (!isRecent(req.headers[TWITCH_MESSAGE_TIMESTAMP])) {
    console.log("403 - Message is too old.");
    res.sendStatus(403);
    return;
  }

  // Get JSON object from body, so you can process the message.
  let notification = JSON.parse(req.body);
  switch (req.headers[MESSAGE_TYPE]) {
    case MESSAGE_TYPE_NOTIFICATION:
      // Respond before processing, otherwise Twitch might time out and retry
      res.sendStatus(204);
      if (isDuplicate(req.headers[TWITCH_MESSAGE_ID])) break;
      handleNotification(notification).catch((err) => {
        console.error("Failed to handle notification:", err);
      });
      break;
    case MESSAGE_TYPE_VERIFICATION:
      res
        .set("Content-Type", "text/plain")
        .status(200)
        .send(notification.challenge);
      break;
    case MESSAGE_TYPE_REVOCATION:
      res.sendStatus(204);
      console.log(`${notification.subscription.type} notifications revoked!`);
      console.log(`reason: ${notification.subscription.status}`);
      console.log(
        `condition: ${JSON.stringify(notification.subscription.condition, null, 4)}`,
      );
      break;
    default:
      res.sendStatus(204);
      console.log(`Unknown message type: ${req.headers[MESSAGE_TYPE]}`);
      break;
  }
});

async function handleNotification({ subscription, event }) {
  if (subscription.type != "channel.chat.message") {
    console.log(`Event type: ${subscription.type}`);
    console.log(JSON.stringify(event, null, 4));
    return;
  }
  // Never react to the bot's own messages
  if (event.chatter_user_id == process.env.SENDER_ID) return;
  const ignoreNonSource =
    process.env.IGNORE_NON_SOURCE?.trim()?.toLowerCase() == "true";
  if (
    ignoreNonSource &&
    event.source_broadcaster_user_id &&
    event.source_broadcaster_user_id !== event.broadcaster_user_id
  ) {
    return;
  }

  if (!token.user) await getToken();
  let msg = event.message.text;
  let lowercaseMsg = msg.toLowerCase();
  if (
    lowercaseMsg.includes(token.user.login) ||
    lowercaseMsg.includes(token.user.display_name.toLowerCase())
  ) {
    const response = SPECIAL_RESPONSES.find(({ pattern }) =>
      pattern.test(lowercaseMsg),
    );
    if (response) {
      await sendMessage(
        event.broadcaster_user_id,
        process.env.SENDER_ID,
        response.emoji,
      );
      return;
    }
  }

  const ignoreRegex = process.env.IGNORE_REGEX;
  if (ignoreRegex && new RegExp(ignoreRegex).test(msg)) {
    console.log(`Ignored: ${msg}`);
    return;
  }
  if (buttifiable(msg, BUTTIFY_FREQUENCY)) {
    const buttified = buttify(msg, BUTTIFY_WORD, BUTTIFY_RATE);
    if (buttified) {
      await sendMessage(
        event.broadcaster_user_id,
        process.env.SENDER_ID,
        buttified,
      );
    }
  }
}

function verifyMessage(hmac, verifySignature) {
  const expected = Buffer.from(hmac);
  const actual = Buffer.from(verifySignature ?? "");
  // timingSafeEqual throws if the lengths differ
  return (
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual)
  );
}

function isRecent(timestamp) {
  // An invalid timestamp results in NaN and is therefore not recent
  return Date.now() - Date.parse(timestamp) <= MAX_MESSAGE_AGE_MS;
}

// Message id => time it was received. Older messages are already rejected by
// isRecent, so ids only need to be remembered for MAX_MESSAGE_AGE_MS.
const seenMessages = new Map();

function isDuplicate(id) {
  const now = Date.now();
  for (const [seenId, receivedAt] of seenMessages) {
    if (now - receivedAt <= MAX_MESSAGE_AGE_MS) break; // Ordered by time
    seenMessages.delete(seenId);
  }
  if (seenMessages.has(id)) return true;
  seenMessages.set(id, now);
  return false;
}

// Only start the server when executed directly, not when imported by the tests
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT || 3000;

  const server = app.listen(port, () => {
    console.log(`Server ready on port ${port}.`);
  });

  // Node doesn't exit on SIGTERM by default when running as PID 1 in Docker
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      console.log(`Received ${signal}, shutting down.`);
      server.close();
    });
  }
}
