// Tests for the general actions of the display page (display/custom-actions.js).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeAction, validateAction, describeAction, fillTemplate, bodyMode, applyCounter, gestureId, labelFromId, ACTION_TYPES,
} from "../display/custom-actions.js";

const moduleActions = { next: { label: "Next section", run() {} }, select: { label: "Select", hidden: true, run() {} }, back: { label: "Back", undo: true } };

test("normalizeAction: names, objects, lists", () => {
  assert.deepEqual(normalizeAction("next", moduleActions), { type: "module", name: "next" });
  assert.deepEqual(normalizeAction("undo", moduleActions), { type: "undo" });
  assert.equal(normalizeAction("", moduleActions), null);
  assert.equal(normalizeAction(null, moduleActions), null);
  const seq = normalizeAction(["next", { type: "speak", text: "Hi" }], moduleActions);
  assert.equal(seq.type, "sequence");
  assert.equal(seq.actions.length, 2);
  assert.equal(seq.actions[1].rate, 1, "defaults are filled in");
});

test("normalizeAction: an object with a module action type stays a module action", () => {
  const n = normalizeAction({ type: "select", index: 2 }, moduleActions);
  assert.equal(n.type, "module");
  assert.equal(n.name, "select");
  assert.equal(n.args.index, 2);
});

test("validateAction: finds missing and wrong settings", () => {
  assert.deepEqual(validateAction("next", moduleActions), []);
  assert.match(validateAction("jump", moduleActions)[0], /not an action/);
  assert.match(validateAction({ type: "speak" }, moduleActions)[0], /empty/);
  assert.match(validateAction({ type: "webhook", url: "ftp://x" }, moduleActions).join(), /https/);
  assert.match(validateAction({ type: "webhook", url: "https://x.test", headers: "{bad" }, moduleActions).join(), /not valid JSON/);
  assert.match(validateAction({ type: "counter", name: "reps", op: "multiply" }, moduleActions).join(), /must be one of/);
  assert.match(validateAction({ type: "teleport" }, moduleActions)[0], /unknown action type/);
  assert.deepEqual(validateAction({ type: "webhook", url: "https://maker.ifttt.com/trigger/x/with/key/{{secret.ifttt}}" }, moduleActions), []);
  assert.match(validateAction([{ type: "speak" }], moduleActions)[0], /^step 1:/);
});

test("fillTemplate: placeholders in text, URL and JSON mode", () => {
  const ctx = { vars: { gesture: "circle", label: 'He said "hi"', confidence: 0.9 }, counters: { reps: 7 }, secrets: { key: "a b&c" } };
  assert.equal(fillTemplate("{{gesture}} {{confidence}} {{counter.reps}} {{counter.none}}", ctx), "circle 0.9 7 0");
  assert.equal(fillTemplate("https://x.test/?k={{secret.key}}", ctx, "url"), "https://x.test/?k=a%20b%26c");
  const json = fillTemplate('{ "label": "{{label}}" }', ctx, "json");
  assert.equal(JSON.parse(json).label, 'He said "hi"');
  assert.equal(fillTemplate("{{unknown}}|{{secret.missing}}", ctx), "|");
});

test("bodyMode follows the content type", () => {
  assert.equal(bodyMode("application/json"), "json");
  assert.equal(bodyMode("application/x-www-form-urlencoded"), "url");
  assert.equal(bodyMode("text/plain"), "text");
});

test("applyCounter: add, subtract, set, reset, without changing the input", () => {
  const c = { reps: 2 };
  assert.deepEqual(applyCounter(c, { name: "reps", op: "add", amount: 3 }), { reps: 5 });
  assert.deepEqual(applyCounter(c, { name: "reps", op: "subtract", amount: 1 }), { reps: 1 });
  assert.deepEqual(applyCounter(c, { name: "sets", op: "add" }), { reps: 2, sets: 1 });
  assert.deepEqual(applyCounter(c, { name: "reps", op: "set", amount: 10 }), { reps: 10 });
  assert.deepEqual(applyCounter(c, { name: "reps", op: "reset" }), { reps: 0 });
  assert.deepEqual(c, { reps: 2 });
});

test("gesture ids and labels", () => {
  assert.equal(gestureId("Figure 8!"), "figure_8");
  assert.equal(gestureId("  Zig-Zag  "), "zig_zag");
  assert.equal(gestureId("8 shape"), "g_8_shape");
  assert.equal(gestureId("Écrire"), "ecrire");
  assert.equal(labelFromId("figure_eight"), "Figure eight");
});

test("describeAction gives short text", () => {
  assert.equal(describeAction("next", moduleActions), "Next section");
  assert.equal(describeAction({ type: "counter", name: "reps", op: "add", amount: 1 }, moduleActions), "reps +1");
  assert.equal(describeAction({ type: "webhook", url: "https://maker.ifttt.com/x", method: "POST" }, moduleActions), "Webhook POST maker.ifttt.com");
  assert.equal(describeAction(["next", "undo"], moduleActions), "Next section → Undo");
});

test("config/profiles.json: every action is valid for its module", async () => {
  const profiles = JSON.parse(readFileSync(new URL("../config/profiles.json", import.meta.url), "utf8"));
  // The action names of each built-in module (without the browser).
  const MODULE_ACTIONS = {
    panels: ["toggle", "next", "prev", "select"],
    flashcards: ["flip", "knew", "unknown", "back", "review", "restart"],
    timer: ["toggle", "add5", "reset"],
    custom: [],
  };
  for (const p of profiles.profiles) {
    const actions = Object.fromEntries(MODULE_ACTIONS[p.module].map((a) => [a, { run() {} }]));
    for (const [g, a] of [...Object.entries(p.gestures), ...Object.entries(p.keys || {})]) {
      assert.deepEqual(validateAction(a, actions), [], `${p.id} / ${g}`);
    }
  }
});

test("every action type has a label and valid field definitions", () => {
  for (const [type, def] of Object.entries(ACTION_TYPES)) {
    assert.ok(def.label, type);
    for (const f of def.fields) {
      assert.ok(f.key && f.label && f.type, `${type}.${f.key}`);
      if (f.type === "select") assert.ok(f.options.includes(f.default), `${type}.${f.key} default`);
    }
  }
});
