/**
 * Assertions for the memory-decay model.
 * Run: node --experimental-strip-types lib/srs/decay.check.ts
 */
import assert from "node:assert/strict";
import { memoryState, stabilityDays } from "./decay.ts";

const now = new Date("2026-12-20T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

check("never checked: nothing to decay", () => {
  assert.equal(memoryState({ mastery: null, checkedAt: null }, now).state, "none");
});

check("just learned: fresh", () => {
  const s = memoryState({ mastery: 0.9, checkedAt: ago(1) }, now);
  assert.equal(s.state, "fresh");
  assert.ok(s.recall! > 0.9);
});

check("strong topics fade slower than shaky ones", () => {
  assert.ok(stabilityDays(0.9) > stabilityDays(0.6));
  const strong = memoryState({ mastery: 0.9, checkedAt: ago(10) }, now);
  const shaky = memoryState({ mastery: 0.6, checkedAt: ago(10) }, now);
  assert.ok(strong.recall! > shaky.recall!);
});

check("a month untouched: faded", () => {
  assert.equal(memoryState({ mastery: 0.7, checkedAt: ago(30) }, now).state, "faded");
});

check("overdue flashcards pull recall down", () => {
  const without = memoryState({ mastery: 0.9, checkedAt: ago(2) }, now);
  const withCards = memoryState({ mastery: 0.9, checkedAt: ago(2), cards: { total: 10, overdue: 8 } }, now);
  assert.equal(without.state, "fresh");
  assert.ok(withCards.recall! < 0.5);
  assert.notEqual(withCards.state, "fresh");
});

check("never-learned topics don't show as fading", () => {
  assert.equal(memoryState({ mastery: 0.3, checkedAt: ago(40) }, now).state, "none");
});

console.log(`\n${passed} checks passed`);
