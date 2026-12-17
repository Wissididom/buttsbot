import assert from "node:assert/strict";
import { test } from "node:test";
import { buttify } from "../src/buttify.js";

test("replaces every syllable at rate 1", () => {
  assert.equal(buttify("hello", "butt", 1), "buttbutt");
});

test("ignores messages with fewer than two syllables", () => {
  assert.equal(buttify("hi", "butt", 1), null);
  assert.equal(buttify("123 !?", "butt", 1), null);
});
