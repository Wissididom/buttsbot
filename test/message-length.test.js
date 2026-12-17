import assert from "node:assert/strict";
import { test } from "node:test";
import { buttify } from "../src/buttify.js";

test("never exceeds Twitch's limit of 500 characters", () => {
  const message = "hello there friend ".repeat(26);
  for (let i = 0; i < 200; i++) {
    const result = buttify(message, "butt", 10);
    assert.ok(result === null || result.length <= 500);
  }
  assert.equal(buttify("hello ".repeat(100), "butt", 1), null);
});
