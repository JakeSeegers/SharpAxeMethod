// Dialog to choose and set up the action for one gesture (and an optional key).

import { ACTION_TYPES, normalizeAction, validateAction, describeAction } from "./custom-actions.js";
import { el } from "../shared/ui.js";

const KEY_NAMES = { " ": "Space", ArrowRight: "→", ArrowLeft: "←", ArrowUp: "↑", ArrowDown: "↓", Backspace: "⌫" };
export const keyName = (k) => KEY_NAMES[k] || k;

/** Turn a normalized action back into the short form that profiles use. */
function compact(n) {
  if (!n) return null;
  if (n.type === "module") return n.args && Object.keys(n.args).length > 1 ? n.args : n.name;
  if (n.type === "sequence") return n.actions.map(compact);
  if (ACTION_TYPES[n.type] && ACTION_TYPES[n.type].fields.length === 0) return n.type;
  return n;
}

/**
 * @param {object} p
 * @param {string} p.title
 * @param {any} p.action          current action (any profile form) or null
 * @param {string|null} [p.key]   current key, or null; omit p.key to hide the key field
 * @param {object} p.moduleActions actions of the profile module
 * @param {boolean} [p.inSequence] true for a step of a sequence
 * @returns {Promise<null | { action: any, key: string|null }>}  null = cancelled; action null = no action
 */
export function openActionEditor(p) {
  return new Promise((resolve) => {
    const moduleActions = p.moduleActions || {};
    let current = normalizeAction(p.action, moduleActions) || { type: "module", name: Object.keys(moduleActions).find((k) => !moduleActions[k].hidden) || "" };
    let steps = current.type === "sequence" ? [...current.actions] : [];
    let key = p.key ?? null;

    const dlg = el("dialog", { class: "dialog action-editor" });
    const typeSelect = el("select", { "aria-label": "Action" });
    const fieldsBox = el("div", { class: "stack" });
    const problems = el("p", { class: "small", style: "color: var(--error)" });
    const jsonArea = el("textarea", { rows: "6", spellcheck: "false", class: "mono" });
    const keyInput = el("input", { type: "text", readonly: true, placeholder: "Select, then press a key", value: key ? keyName(key) : "" });

    // Options: the profile actions first, then general actions.
    const moduleGroup = el("optgroup", { label: "This profile" });
    for (const [name, def] of Object.entries(moduleActions)) {
      if (def.hidden) continue;
      moduleGroup.append(el("option", { value: "module:" + name }, def.label || name));
    }
    const generalGroup = el("optgroup", { label: "General" });
    for (const [type, def] of Object.entries(ACTION_TYPES)) {
      if (type === "wait" && !p.inSequence) continue;
      if ((type === "zotero" || type === "sharpaxe" || type === "phone") && p.inSequence) continue; // done by another part: only as a gesture's own action
      generalGroup.append(el("option", { value: type }, def.label));
    }
    const seqGroup = el("optgroup", { label: "More" });
    if (!p.inSequence) seqGroup.append(el("option", { value: "sequence" }, "Several actions in order (sequence)"));
    typeSelect.append(moduleGroup, generalGroup, seqGroup);

    function selectedValue(n) {
      return n.type === "module" ? "module:" + n.name : n.type;
    }

    function readForm() {
      const v = typeSelect.value;
      if (v.startsWith("module:")) return { type: "module", name: v.slice(7) };
      if (v === "sequence") return { type: "sequence", actions: steps };
      const out = { type: v };
      for (const f of ACTION_TYPES[v].fields) {
        const input = fieldsBox.querySelector(`[data-key="${f.key}"]`);
        if (!input) continue;
        if (f.type === "checkbox") out[f.key] = input.checked;
        else if (f.type === "number") {
          if (input.value !== "") out[f.key] = Number(input.value);
        } else if (input.value !== "") out[f.key] = input.value;
      }
      return out;
    }

    function syncJson() {
      jsonArea.value = JSON.stringify(compact(normalizeAction(readFormSafe(), moduleActions)), null, 2);
    }
    function readFormSafe() {
      try {
        return readForm();
      } catch {
        return current;
      }
    }

    function renderSteps() {
      const list = el("ol", { class: "steps" });
      steps.forEach((s, i) => {
        list.append(
          el("li", {},
            el("span", {}, describeAction(s, moduleActions)),
            el("span", { class: "row" },
              el("button", { type: "button", class: "quiet", "aria-label": "Edit step", onclick: async () => {
                const r = await openActionEditor({ title: `Step ${i + 1}`, action: s, moduleActions, inSequence: true });
                if (r && r.action !== null) steps[i] = normalizeAction(r.action, moduleActions);
                else if (r) steps.splice(i, 1);
                renderFields();
              } }, "Edit"),
              el("button", { type: "button", class: "quiet", "aria-label": "Move up", disabled: i === 0, onclick: () => {
                [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
                renderFields();
              } }, "↑"),
              el("button", { type: "button", class: "quiet", "aria-label": "Remove step", onclick: () => {
                steps.splice(i, 1);
                renderFields();
              } }, "✕")
            )
          )
        );
      });
      return el("div", { class: "stack" },
        steps.length ? list : el("p", { class: "small muted" }, "No steps yet."),
        el("button", { type: "button", onclick: async () => {
          const r = await openActionEditor({ title: `Step ${steps.length + 1}`, action: null, moduleActions, inSequence: true });
          if (r && r.action !== null) steps.push(normalizeAction(r.action, moduleActions));
          renderFields();
        } }, "Add step"));
    }

    function renderFields() {
      const v = typeSelect.value;
      fieldsBox.replaceChildren();
      if (v === "sequence") fieldsBox.append(renderSteps());
      else if (!v.startsWith("module:")) {
        const values = current.type === v ? current : normalizeAction({ type: v }, moduleActions);
        for (const f of ACTION_TYPES[v].fields) {
          let input;
          const val = values[f.key];
          if (f.type === "textarea") input = el("textarea", { rows: "3", spellcheck: "false" }, val ?? "");
          else if (f.type === "select") input = el("select", {}, f.options.map((o) => el("option", { value: o, selected: o === val }, f.labels?.[o] || o)));
          else if (f.type === "checkbox") input = el("input", { type: "checkbox", checked: !!val });
          else input = el("input", { type: f.type === "number" ? "number" : "text", value: val ?? "", step: "any" });
          input.dataset.key = f.key;
          input.addEventListener("input", syncJson);
          input.addEventListener("change", syncJson);
          fieldsBox.append(f.type === "checkbox"
            ? el("label", { class: "check" }, input, " ", f.label)
            : el("label", { class: "stack field" }, el("span", { class: "small" }, f.label + (f.required ? " *" : "")), input));
        }
        if (v === "notify" && "Notification" in window && Notification.permission !== "granted") {
          fieldsBox.append(el("button", { type: "button", onclick: () => Notification.requestPermission() }, "Allow notifications for this site"));
        }
        if (["message", "speak", "webhook", "open", "app", "room", "notify", "copy"].includes(v)) {
          fieldsBox.append(el("p", { class: "small muted" },
            "Placeholders: {{gesture}} {{label}} {{confidence}} {{time}} {{timestamp}} {{profile}} {{source}} {{counter.NAME}} {{secret.NAME}}"));
        }
        if (v === "open") fieldsBox.append(el("p", { class: "small muted" }, "A gesture is not a click, so the browser blocks new tabs until you allow pop-ups for this site."));
      }
      problems.textContent = "";
      syncJson();
    }

    typeSelect.addEventListener("change", () => {
      current = readFormSafe();
      if (typeSelect.value === "sequence" && !steps.length && current.type !== "sequence") steps = [];
      renderFields();
    });

    keyInput.addEventListener("keydown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" || e.key === "Tab") return;
      if (e.key === "Delete") key = null;
      else key = e.key;
      keyInput.value = key ? keyName(key) : "";
    });

    const applyJson = el("button", { type: "button", onclick: () => {
      try {
        const parsed = JSON.parse(jsonArea.value);
        current = normalizeAction(parsed, moduleActions) || current;
        steps = current.type === "sequence" ? [...current.actions] : steps;
        typeSelect.value = selectedValue(current);
        renderFields();
      } catch (e) {
        problems.textContent = "The JSON is not valid: " + e.message;
      }
    } }, "Use this JSON");

    const done = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };

    dlg.append(
      el("h2", {}, p.title),
      el("label", { class: "stack field" }, el("span", { class: "small" }, "Action"), typeSelect),
      fieldsBox,
      p.key !== undefined
        ? el("label", { class: "stack field" }, el("span", { class: "small" }, "Keyboard key for the same action (Delete removes it)"), keyInput)
        : null,
      el("details", {}, el("summary", { class: "small" }, "Advanced: edit as JSON"), el("div", { class: "stack", style: "margin-top:.5rem" }, jsonArea, applyJson)),
      problems,
      el("div", { class: "dialog-buttons" },
        el("button", { type: "button", class: "quiet", onclick: () => done({ action: null, key: null }) }, p.inSequence ? "Remove step" : "Remove action"),
        el("button", { type: "button", class: "quiet", onclick: () => done(null) }, "Cancel"),
        el("button", { type: "button", class: "primary", onclick: () => {
          const action = compact(normalizeAction(readForm(), moduleActions));
          const list = validateAction(action, moduleActions);
          if (list.length) {
            problems.textContent = "Correct this first: " + list.join("; ") + ".";
            return;
          }
          done({ action, key });
        } }, "Save")
      )
    );
    dlg.addEventListener("cancel", (e) => {
      e.preventDefault();
      done(null);
    });
    typeSelect.value = selectedValue(current);
    if (!typeSelect.value) typeSelect.selectedIndex = 0;
    document.body.append(dlg);
    renderFields();
    dlg.showModal();
  });
}
