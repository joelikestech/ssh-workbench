"use strict";

// What the remote shell prints, on its way to the window that shows it.
//
// A shell can print far faster than a terminal can draw. `cat` of a large log
// arrives as tens of thousands of SSH packets a second, and sending each one to the
// window as its own message means the window spends its time receiving messages
// rather than drawing, while everything it has not yet drawn piles up in memory --
// in this process, in the pipe between the two, and in the terminal's own queue.
// Ctrl+C then appears to do nothing, because the output it stopped is still seconds
// deep in that queue.
//
// Two things fix that, and this class does both:
//
// - Output is gathered and sent at most once every few milliseconds. The first
//   piece after a quiet spell goes at once, so a keystroke's echo is never held
//   back; only a stream that is already flowing is batched.
// - The window says how much it has drawn (`ack`). When too much is outstanding the
//   shell's channel is paused, which stops this end granting the host more room to
//   send, and the program on the host blocks on its own output exactly as it would
//   on a slow real terminal. It is resumed once the window has caught up.
//
// Sizes are in characters, because that is what both ends can count cheaply.

const FLUSH_MILLISECONDS = 8;
const FLUSH_CHARACTERS = 64 * 1024;
const HIGH_WATER = 512 * 1024;
const LOW_WATER = 128 * 1024;

class TerminalFeed {
  constructor({
    send, pause, resume,
    delay = FLUSH_MILLISECONDS, flushAt = FLUSH_CHARACTERS, high = HIGH_WATER, low = LOW_WATER,
    now = () => Date.now(),
  }) {
    this.send = send;
    this.pause = pause;
    this.resume = resume;
    this.delay = delay;
    this.flushAt = flushAt;
    this.high = high;
    this.low = low;
    this.now = now;
    this.pieces = [];
    this.waiting = 0;
    this.outstanding = 0;
    this.paused = false;
    this.timer = null;
    this.lastFlush = -Infinity;
  }

  push(text) {
    if (!text) return;
    this.pieces.push(text);
    this.waiting += text.length;
    if (this.waiting >= this.flushAt) return this.flush();
    if (this.timer) return undefined;
    const since = this.now() - this.lastFlush;
    if (since >= this.delay) return this.flush();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, Math.max(1, this.delay - since));
    return undefined;
  }

  // Sends whatever has been gathered. Called on its own before anything that has to
  // come after the output already received, such as the notice that the shell ended.
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.pieces.length) return;
    const text = this.pieces.length === 1 ? this.pieces[0] : this.pieces.join("");
    this.pieces = [];
    this.waiting = 0;
    this.lastFlush = this.now();
    this.outstanding += text.length;
    this.send(text);
    if (!this.paused && this.outstanding > this.high) {
      this.paused = true;
      this.pause();
    }
  }

  // The window has drawn `count` characters. A count that is not a sensible number
  // is ignored: it comes from the window, and must not be able to wedge the shell.
  ack(count) {
    const drawn = Number(count);
    if (!Number.isFinite(drawn) || drawn <= 0) return;
    this.outstanding = Math.max(0, this.outstanding - drawn);
    if (this.paused && this.outstanding <= this.low) {
      this.paused = false;
      this.resume();
    }
  }

  // A new shell starts from nothing: what the old one still had on its way is
  // dropped, and the new channel has never been paused.
  reset() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pieces = [];
    this.waiting = 0;
    this.outstanding = 0;
    this.paused = false;
    this.lastFlush = -Infinity;
  }
}

module.exports = { TerminalFeed, FLUSH_MILLISECONDS, FLUSH_CHARACTERS, HIGH_WATER, LOW_WATER };
