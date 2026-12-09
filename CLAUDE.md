# Sharp Axe Method: notes for Claude

Sharp Axe is ONE connected app. These parts must work together as one app:

- The main page (`index.html`, the to-do app) with `shared/home-gestures.js` (✋ Gestures, 📚 Bookshelf).
- The phone page (`phone/`): it records and recognizes gestures, and has the Shelf tab.
- The display page (`display/`): profiles for slides, videos and other pages.
- The Chrome extension `JakeSeegers/ohm-zotero-chrome`: Zotero saves, the reading shelf and the Zotero key.

The user has little time. Do not give them half-connected work.

## Rule: walk through the user journeys before you call work done

1. Before you build, read the journeys below. Find each place where the change touches a journey.
2. Ask: "What would the user try next?" If the answer is not possible, add it to the plan.
3. Test the journeys end to end with Playwright: the real relay (Supabase), the extension loaded, the phone page with the debug buttons.
4. Hand over one short list of changes and one install. Do not ask the user to test work that you can test.

## The user journeys

1. **First setup.** The user opens Sharp Axe on the computer. The extension links by itself (no room code). The first time, sensible defaults are set: Circle → save to Zotero, Flick right → reading shelf, Flick left → open the bookshelf. The user scans the QR code in ✋ Gestures with the phone.
2. **Reading at the desk.** An article is in front in Chrome. A gesture saves it to Zotero, adds it to the reading shelf, or marks it as read. The user opens 📚 Bookshelf on the Sharp Axe page, marks pages as read, searches the Zotero library, saves a shelf page to Zotero, or makes a task from it ("Read: title").
3. **Phone only (on the sofa).** The phone's Shelf tab shows the shelf and the library. "Open here" opens on the phone, "On computer" opens in Chrome. With the computer off, the phone shows the last copy of the shelf. A gesture can open the Shelf tab ("Open the bookshelf on the phone"). The Use tab shows the current task and the focus timer ("Now" card): Done, Next task, Start/Pause, and add a to-do. The phone vibrates when the focus timer finishes.
4. **Training and focus.** Gestures control the timer and the tasks on the Sharp Axe page (sharpaxe actions). A toast on the page shows what happened.
5. **A new gesture.** The user adds and trains it on the phone (Train tab). Its name shows at once in ✋ Gestures and on the phone's Use tab. The user can choose its action on the computer or on the phone (Edit).
6. **Claude helps (optional).** With Claude set up in the extension settings, ✨ buttons show: "Break down with Claude" (focus card, task editor, phone Now card, gesture `break_down`), "✨ Add" (a to-do in plain words, on the home list and the phone), and "✨ Summary" on bookshelf items (with "+ task" buttons). If the AI fails, a ✨ Add still adds the to-do as written.

## How the parts connect

- One gesture list: `gesture.setting.gestureActions` in localStorage (main page and display page, same origin). Only the main page (or the display page without it) saves it. The phone sends `map_set` app messages.
- App messages between the phone and Sharp Axe: `now_get` / `now` (current task and timer), `do` (complete_task, next_task, timer_toggle, timer_reset), `task_add`, `done`, `timer_done`.
- Other apps (for example Claude Code) add full to-dos with `tasks_add {tasks: [...]}` (see `addFullTasks` in `shared/home-gestures.js`). The to-dos use the export file format (`sharp-axe-todos`, version 2), cleaned by `tasksFromImport` in `index.html`: one format for files and for the relay. They send it with the Supabase Broadcast REST endpoint; Sharp Axe must be open.
- The relay: `shared/relay.js` (Supabase Broadcast). Events: gesture, ack, info, result, app. The extension has a copy in `lib/gesture/relay.js`: keep the two copies the same.
- Peer names: "Sharp Axe", "Display page", "Zotero extension", "Phone".
- Claude: the key stays in the extension (`lib/assist.js`). Sharp Axe sends `sharpaxe:ai {kind: steps | parse_task | summary}`; the phone sends the app message `ai` (summary only) or asks Sharp Axe (`do: break_down`, `task_add` with `smart`).
- The main page asks the extension directly (`externally_connectable`, see `shared/zotero-link.js`). The phone goes through the relay (`shelf_get`, `shelf_action`). Nothing goes to the cloud.

## Rules

- Use only the Supabase publishable (anon) key in the client code. Never put a secret or service key in the repository.
- Put the OAuth client ID in a configuration file. Never put a client secret in the repository.
- Write user-facing text and replies in simple English (ASD-STE100).
- Run `npm test` before a commit.
