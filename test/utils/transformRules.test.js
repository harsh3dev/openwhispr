const test = require("node:test");
const assert = require("node:assert/strict");

const load = () => import("../../src/utils/transformRules.ts");
const run = async (text, mode = "quick") => (await load()).applyTransformRules(text, mode);

test("removes fillers and their commas", async () => {
  assert.equal(await run("so, um, I think we should go"), "So, I think we should go");
  assert.equal(await run("Um, hello there"), "Hello there");
  assert.equal(await run("it works, uh."), "It works.");
});

test("collapses stutters but keeps real double words", async () => {
  assert.equal(await run("I I I think the the plan is good"), "I think the plan is good");
  assert.equal(await run("w-we should go"), "We should go");
  assert.equal(await run("He said that that was wrong"), "He said that that was wrong");
  assert.equal(await run("It had had a crack"), "It had had a crack");
  assert.equal(await run("That is very very good"), "That is very very good");
});

test("spoken numbers become digits in quick mode only", async () => {
  assert.equal(await run("I have twenty five apples"), "I have 25 apples");
  assert.equal(await run("one hundred and five items"), "105 items");
  assert.equal(await run("three point five percent"), "3.5%");
  assert.equal(await run("it costs fifty dollars"), "It costs $50");
  assert.equal(await run("call five five five one two three four"), "Call 5551234");
  assert.equal(await run("in twenty twenty six"), "In 2026");
  assert.equal(await run("I have twenty five apples", "plain"), "I have twenty five apples");
});

test("the word one stays a word unless it carries a unit", async () => {
  assert.equal(await run("no one of them knew"), "No one of them knew");
  assert.equal(await run("wait one hour"), "Wait 1 hour");
});

test("tidies spacing and capitalisation", async () => {
  assert.equal(await run("i think  so . we can go"), "I think so. We can go");
  assert.equal(await run("i'm sure i'll go"), "I'm sure I'll go");
});

test("rules are English and Latin script only", async () => {
  const { transformRulesApply } = await load();
  assert.equal(transformRulesApply("en", "hello"), true);
  assert.equal(transformRulesApply("hi", "hello"), false);
  assert.equal(transformRulesApply(undefined, "नमस्ते"), false);
});
