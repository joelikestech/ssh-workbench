"use strict";

// Terminal output on its way to the window: gathered into a few messages a frame,
// and held back at the source while the window is behind on drawing it.

const test = require("node:test");
const assert = require("node:assert/strict");
const { TerminalFeed } = require("../lib/terminal-feed");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------ terminal feed */

function feedHarness(options = {}) {
  const log = { sent: [], pauses: 0, resumes: 0 };
  let clock = 1000;
  const feed = new TerminalFeed({
    send: (text) => log.sent.push(text),
    pause: () => { log.pauses += 1; },
    resume: () => { log.resumes += 1; },
    now: () => clock,
    ...options,
  });
  return { feed, log, advance: (ms) => { clock += ms; } };
}

test("the first output after a quiet spell is sent at once", () => {
  const { feed, log } = feedHarness();
  feed.push("x");
  assert.deepEqual(log.sent, ["x"], "a keystroke's echo is not held back");
});

test("output that keeps coming is gathered into one message", async () => {
  const { feed, log } = feedHarness({ delay: 10 });
  feed.push("a");
  for (let index = 0; index < 500; index += 1) feed.push("b");
  assert.equal(log.sent.length, 1, "only the first piece has gone");
  await sleep(40);
  assert.equal(log.sent.length, 2);
  assert.equal(log.sent[1], "b".repeat(500));
});

test("a large burst is sent without waiting for the timer", () => {
  const { feed, log } = feedHarness({ flushAt: 100 });
  feed.push("a");
  feed.push("b".repeat(60));
  feed.push("c".repeat(60));
  assert.equal(log.sent.length, 2);
  assert.equal(log.sent[1].length, 120);
});

test("the shell is paused while the window is behind and resumed once it catches up", () => {
  const { feed, log, advance } = feedHarness({ delay: 0, high: 1000, low: 200 });
  for (let index = 0; index < 5; index += 1) { feed.push("x".repeat(300)); advance(1); }
  assert.equal(log.pauses, 1, "paused once, however far over the mark it goes");
  feed.ack(600);
  assert.equal(log.resumes, 0, "still more outstanding than the low mark");
  feed.ack(700);
  assert.equal(log.resumes, 1);
  feed.push("x".repeat(1200));
  assert.equal(log.pauses, 2, "and it can be paused again");
});

test("an acknowledgement that is not a number cannot wedge or unwedge the shell", () => {
  const { feed, log } = feedHarness({ delay: 0, high: 10, low: 5 });
  feed.push("x".repeat(50));
  assert.equal(log.pauses, 1);
  for (const junk of [NaN, -5, "lots", undefined, Infinity, {}]) feed.ack(junk);
  assert.equal(log.resumes, 0);
  feed.ack(50);
  assert.equal(log.resumes, 1);
});

test("flush sends what is waiting, so the notice that the shell ended comes after its output", () => {
  const { feed, log } = feedHarness({ delay: 1000 });
  feed.push("first");
  feed.push("last words");
  feed.flush();
  assert.deepEqual(log.sent, ["first", "last words"]);
});

test("a restarted shell owes the window nothing from the old one", async () => {
  const { feed, log } = feedHarness({ delay: 10, high: 10, low: 5 });
  feed.push("x".repeat(50));
  feed.push("still waiting");
  feed.reset();
  await sleep(30);
  assert.equal(log.sent.length, 1, "what was waiting was dropped, not sent late");
  feed.push("y");
  assert.equal(log.sent[1], "y");
  assert.equal(log.pauses, 1, "the new shell is not paused by the old one's backlog");
});
