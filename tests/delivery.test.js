// Tests for shared/delivery.js (confirmation, resend, queue, duplicates) and the status text.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createDelivery, isEventId } from "../shared/delivery.js";
import { statusText } from "../shared/relay-status.js";
import { cleanEvent } from "../shared/relay.js";

// A fake clock with timers, so the tests do not wait.
function fakeClock() {
  let t = 0;
  let timers = [];
  let next = 1;
  return {
    now: () => t,
    setTimer: (fn, ms) => {
      const id = next++;
      timers.push({ id, at: t + ms, fn });
      return id;
    },
    clearTimer: (id) => {
      timers = timers.filter((x) => x.id !== id);
    },
    async advance(ms) {
      const end = t + ms;
      for (;;) {
        await new Promise((r) => setImmediate(r)); // let pending promises set their timers
        timers.sort((a, b) => a.at - b.at);
        const due = timers[0];
        if (!due || due.at > end) break;
        timers.shift();
        t = due.at;
        due.fn();
        await new Promise((r) => setImmediate(r));
      }
      t = end;
      await new Promise((r) => setImmediate(r));
    },
  };
}

// Two ends joined by a fake network that can be up or down and can lose messages.
function pair({ loseFirst = 0 } = {}) {
  const clock = fakeClock();
  const net = { up: true, lose: loseFirst, sent: [] };
  const received = [];
  let phone, display;
  const link = (getOther) => ({
    transmit: async (event, payload) => {
      if (!net.up) return false;
      net.sent.push(event);
      if (event === "gesture" && net.lose > 0) {
        net.lose--;
        return true; // went out, but is lost on the way
      }
      queueMicrotask(() => getOther().receive(event, structuredClone(payload)));
      return true;
    },
    isUp: () => net.up,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  phone = createDelivery({ ...link(() => display), deliver: () => {} });
  display = createDelivery({ ...link(() => phone), deliver: (p) => received.push(p) });
  return { clock, net, phone, display, received };
}

test("delivery: an event is delivered once and confirmed", async () => {
  const { clock, phone, received } = pair();
  const r = phone.send({ gesture: "circle", confidence: 0.9 });
  await clock.advance(10);
  const res = await r;
  assert.equal(res.delivered, true);
  assert.equal(res.tries, 1);
  assert.equal(received.length, 1);
  assert.ok(isEventId(received[0].id));
});

test("delivery: a lost event is sent again, and the display runs it once", async () => {
  const { clock, phone, received, net } = pair({ loseFirst: 2 });
  const r = phone.send({ gesture: "twist", confidence: 0.8 });
  await clock.advance(5000);
  const res = await r;
  assert.equal(res.delivered, true);
  assert.equal(res.tries, 3);
  assert.equal(received.length, 1);
  assert.equal(net.sent.filter((e) => e === "gesture").length, 3);
});

test("delivery: a duplicate (the confirmation was lost) runs only once", async () => {
  const received = [];
  const acks = [];
  const display = createDelivery({ transmit: async (e, p) => (acks.push(p.id), true), isUp: () => true, deliver: (p) => received.push(p) });
  const ev = { gesture: "circle", confidence: 0.9, id: "abcdef123" };
  display.receive("gesture", ev);
  display.receive("gesture", ev);
  assert.equal(received.length, 1);
  assert.deepEqual(acks, ["abcdef123", "abcdef123"]); // confirmed both times
});

test("delivery: events wait while the connection is down and go out when it comes back", async () => {
  const { clock, phone, received, net } = pair();
  net.up = false;
  const r1 = phone.send({ gesture: "circle", confidence: 0.9 });
  const r2 = phone.send({ gesture: "flick_left", confidence: 0.9 });
  await clock.advance(3000);
  assert.equal(received.length, 0);
  assert.equal(phone.waiting, 2);
  net.up = true;
  phone.flush();
  await clock.advance(10);
  assert.equal((await r1).delivered, true);
  assert.equal((await r2).delivered, true);
  assert.deepEqual(received.map((e) => e.gesture), ["circle", "flick_left"]);
});

test("delivery: an event that is too old is dropped, not sent late", async () => {
  const { clock, phone, received, net } = pair();
  net.up = false;
  const r = phone.send({ gesture: "circle", confidence: 0.9 });
  await clock.advance(10001);
  const res = await r;
  assert.equal(res.delivered, false);
  assert.equal(res.reason, "not_connected");
  net.up = true;
  phone.flush();
  await clock.advance(100);
  assert.equal(received.length, 0);
});

test("delivery: with no display, the result is no_confirmation", async () => {
  const clock = fakeClock();
  const phone = createDelivery({ transmit: async () => true, isUp: () => true, deliver: () => {}, ...clock });
  const r = phone.send({ gesture: "circle", confidence: 0.9 });
  await clock.advance(11000);
  const res = await r;
  assert.equal(res.delivered, false);
  assert.equal(res.reason, "no_confirmation");
  assert.ok(res.tries >= 6);
});

test("delivery: events from a source without ids are delivered with no confirmation", () => {
  const received = [];
  let sent = 0;
  const d = createDelivery({ transmit: async () => (sent++, true), isUp: () => true, deliver: (p) => received.push(p) });
  d.receive("gesture", { gesture: "circle", confidence: 1 });
  d.receive("gesture", { gesture: "circle", confidence: 1 });
  assert.equal(received.length, 2);
  assert.equal(sent, 0);
});

test("relay: cleanEvent keeps a valid id and drops a bad one", () => {
  assert.equal(cleanEvent({ gesture: "circle", confidence: 1, id: "abcDEF234" }).id, "abcDEF234");
  assert.equal(cleanEvent({ gesture: "circle", confidence: 1, id: "<script>" }).id, undefined);
});

test("status text: reconnecting shows the wait, and warns once after 6 tries", () => {
  assert.equal(statusText("connected", {}, "supabase").state, "ok");
  const r = statusText("reconnecting", { attempt: 2, waitMs: 2100 });
  assert.equal(r.text, "Reconnecting in 2 s…");
  assert.equal(r.warn, undefined);
  assert.ok(statusText("reconnecting", { attempt: 6, waitMs: 15000 }).warn);
  assert.equal(statusText("reconnecting", { attempt: 7, waitMs: 15000 }).warn, undefined);
  assert.equal(statusText("offline").text, "No network");
});
