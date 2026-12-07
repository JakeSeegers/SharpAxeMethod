# Sharp Axe Method

This repository has two parts on one GitHub Pages site:

- **The to-do app** at `/` (`index.html`). For its Google Drive setup, see `GOOGLE-SETUP.md`.
- **Gesture study** at `/phone/` and `/display/`. You move your phone in the air, and a page on your PC does an action. This README is about this part.

Site: `https://jakeseegers.github.io/SharpAxeMethod/`

## How gesture study works

1. The **display page** (`/display/`) opens on the PC. It shows a room code and a QR code.
2. The **phone page** (`/phone/`) reads the accelerometer and the gyroscope. While you hold the large area on the screen, it records one gesture. When you release, it recognizes the gesture on the phone.
3. The phone sends only the gesture name through **Supabase Realtime Broadcast**, for example `{ "gesture": "circle", "confidence": 0.91, "time": 1733580000000, "source": "phone", "label": "Circle" }`. It never sends raw sensor data.
4. The display page does the action of the active profile, for example "open the panel".

The PC needs only a web browser. Mouse and keyboard continue to work at the same time as gestures.

| Gesture | Panels | Flashcards | Timer |
|---|---|---|---|
| Circle (one full loop) | Open / close the section | Flip | Start / pause |
| Flick right | Next section | Knew it | +5 minutes |
| Flick left | Previous section | Did not know it | Reset |
| Twist (roll the wrist) | Undo | Back (undo) | Undo |

These are the defaults. You can add your own gestures on the phone. Any gesture can do any action: a profile action, a message, a counter, a webhook to another service, or a sequence of actions. See [Profiles and actions](#profiles-and-actions).

## Set up Supabase (one time)

Supabase does two jobs:

- **Realtime Broadcast** is the live relay. It needs no table.
- **Cloud save** stores your training examples, settings, log, profiles, and decks. It uses one table that only your passphrase opens.

### 1. Put the project values in the configuration

The values for this project are already in `shared/config.js`:

- `supabaseUrl`: the project URL, for example `https://xxxx.supabase.co`.
- `supabasePublishableKey`: the **publishable** key (`sb_publishable_...`) or the legacy `anon` key.

To use a different project, go to **Project Settings → API Keys** in Supabase and copy the two values into `shared/config.js`.

CAUTION: Never put the `secret` key or the `service_role` key in this repository. Anyone can read a public repository. The publishable key is safe in client code.

### 2. Make the cloud save table

1. In Supabase, open the **SQL Editor**.
2. Paste the full contents of `supabase/setup.sql`.
3. Select **Run**.

You can run the script again. It does not erase data.

### 3. Make sure that Realtime accepts public channels

1. Go to **Realtime → Settings**.
2. Make sure that public channels are allowed. In some versions this is the option "Allow public access". If the project accepts private channels only, the relay cannot connect.

NOTE: A free Supabase project pauses after about one week with no activity. If the relay or the cloud stops working, open the Supabase dashboard and restore the project.

### How the passphrase protects your data

- The table has row-level security and no policies. The publishable key cannot read or write it directly.
- The pages call database functions. Each function compares your passphrase with a bcrypt hash before it reads or writes.
- The first passphrase that you set from a page is stored. After that, nobody can set a new one from a page.
- A wrong passphrase gets an error after a delay of one second. Supabase does not count wrong attempts. For this reason, use a long passphrase: 5 or more random words (16 characters minimum).

To reset the passphrase, run this in the SQL editor. Then set a new passphrase on one of the pages.

```sql
delete from public.gesture_owner;
```

The room code protects the live relay. Anyone who knows your room code can send gestures to your display page while it is open. The display page makes a random code of 10 characters and keeps it after a reload, so a paired phone connects again by itself. To stop an old phone or link, select **New room code**.

## Publish on GitHub Pages

1. In the GitHub repository, go to **Settings → Pages**.
2. Under **Source**, select **GitHub Actions**.
3. Merge to `main`.

The workflow `.github/workflows/pages.yml` publishes `index.html` and the folders that the gesture pages use: `phone`, `display`, `shared`, `recognition`, `config`, `content`, `decks`, `vendor`.

NOTE: Phone browsers give motion data only on HTTPS pages. Use the GitHub Pages address on the phone, not a local file.

## Use it

1. On the PC, open `https://jakeseegers.github.io/SharpAxeMethod/display/`.
2. Scan the QR code with the phone. You can also open `/phone/` and type the room code.
3. On the phone, select **Start**. On iOS, select **Allow** for motion access.
4. Make sure that both pages show "Relay connected" and that each page shows the other one as connected.
5. Record training examples (next section).
6. In **Use** mode, press and hold the large area. Do one gesture. Release.

The phone gives feedback for each result:

- On Android, it vibrates.
- On iOS Safari, which has no vibration, it plays a short sound.
- Both show a green flash when the display page confirms the gesture, and a red flash for a rejected or undelivered one.

The display page shows the gesture name and the confidence for one second.

A gesture is sent only if all of these conditions are true:

- You held the area during the gesture.
- The confidence is at or above the minimum (60% by default).
- The cooldown after the last gesture has ended (500 ms by default).

The phone keeps the screen on while the page is open, where the browser supports the Screen Wake Lock API. The top of the phone page shows the sample rate that the phone actually delivers.

To end a session, select **End session**. If the cloud is unlocked, the page saves to the cloud first.

### Connection and delivery

After you select **Start**, the phone tries to stay connected until you select **End session**.

- **Delivery confirmation.** The display page confirms each gesture that it gets. The phone shows "Delivered" or "Not delivered" under the result. If no confirmation comes in 1.5 seconds, the phone sends the gesture again. The display page runs each gesture only once, also if it gets it two times.
- **Short breaks.** While the connection is down, gestures wait on the phone and go out when it comes back. A gesture that is not delivered in 10 seconds is dropped, because a late command is worse than no command.
- **Automatic reconnect.** When the connection fails, both pages connect again by themselves. The wait between tries increases: 1, 2, 4, 8, then 15 seconds. The status pill shows "Reconnecting in N s". Select the pill to try at once.
- **Network and sleep.** When the network comes back, or the page becomes visible after 10 seconds or more, the page makes a new connection at once. "No network" shows while the phone has no network.
- **Hidden tabs.** The keep-alive signal runs in a Web Worker, so a hidden display tab on the PC stays connected.
- **Reloads.** If the phone page reloads, it starts the session again by itself. Where the phone needs a tap for motion access (iOS), select **Resume session**. The display page keeps its room code after a reload.
- **Screen on.** Both pages keep the screen on while they are visible, where the browser supports it.

Things the pages cannot fix:

- A phone with its screen off, or with the browser in the background, stops the page. Keep the phone page open and visible. iOS before 16.4 cannot keep the screen on: set Auto-Lock to a longer time.
- A sleeping PC drops the connection. The display page connects again when the PC wakes up.
- A free Supabase project is paused after about a week with no use. After 6 failed tries, the pages show a message about this. Restore the project in the Supabase dashboard.

## Train the gestures

The recognizer learns from your own examples. You need about 20–30 examples of each gesture.

1. On the phone, select **Train**.
2. Select a gesture, for example **Circle**.
3. Hold the area, do the gesture one time, and release. The counter increases by one.
4. Do step 3 until the counter shows 25. Then select the next gesture.
5. Open **Training data** and select **Self-test**. The self-test compares each example with all the other examples and shows the mistakes.

Recommendations for good training data:

- Hold the phone the same way for training and for use, for example like a TV remote with the screen up.
- Change the speed and the size of the movement a little between examples.
- Release soon after the movement stops.
- If the self-test confuses two gestures, record more examples of both. Make the two movements more different.

### Add your own gestures

1. On the phone, select **Train**, then **Add gesture**.
2. Type a name, for example "Zigzag". The page makes an id from it (`zigzag`). The display page uses the id.
3. Record 20–30 examples.
4. On the display page, do the gesture one time. It then shows in the **Gesture map**. Select **Edit** to give it an action.

**Rename** changes only the name. The id stays the same, so the display page keeps the action. **Delete gesture** deletes the gesture and its examples.

The phone tests each new example against your other gestures. If many new examples look like another gesture, it shows a warning. Then make the two movements more different, or record more examples of both. 6–8 clearly different gestures work well. Each additional gesture makes confusion more likely.

The phone measures only its own movement and rotation. Use movements of the arm or the wrist, not of the fingers.

### Training data files

The examples and the gesture list stay in the browser storage of the phone. **Export JSON** saves a backup file. **Import JSON** adds the examples from a file or replaces your examples with them.

### Why DTW

The recognizer uses dynamic time warping (DTW) on six channels: linear acceleration (x, y, z, without gravity) and rotation rate (x, y, z). It compares a new gesture with each saved example and takes the average of the 3 nearest examples of each gesture.

- DTW needs only a few examples and no training step.
- DTW accepts a fast or a slow version of the same movement.
- A `$1`-style recognizer turns every path to the same direction. It then cannot tell "flick left" from "flick right". It also cannot see a twist, because a wrist roll makes almost no 2D path.
- The sensor values are in the axes of the phone, not of the room. As a result, the angle of your wrist does not change the result.

The confidence (0–1) has two parts. The first part is how near the best match is, compared to the normal spread of that gesture. The second part is how much nearer the best gesture is than the second-best gesture.

The recognition code is in `recognition/` and has no browser code. To use a different method, write a module with the same interface: `train(examples)` and `classify(samples) → { gesture, confidence }`.

## Change the settings

| What | Where |
|---|---|
| Default minimum confidence, cooldown, DTW settings | `config/recognition.json` |
| Minimum confidence and cooldown on one phone | Phone page → **Recognition settings** |
| Gesture → action maps and keyboard keys | Display page → **Gesture map** → **Edit** (default: `config/profiles.json`) |
| Gestures | Phone page → **Train** → **Add gesture** |
| Panel sections | `content/panels.json` |
| Sample flashcard deck | `decks/sample.json` |

### Flashcard decks

On the display page, select the **Flashcards** profile. Then select **Load deck (JSON or CSV)**.

- JSON: `{ "name": "My deck", "cards": [ { "front": "Question", "back": "Answer" } ] }`
- CSV: a header line `front,back`, then one card on each line. See `decks/sample.csv`.

## Profiles and actions

A profile maps each gesture to an action. The gesture names stay general (`circle`, `zigzag`, …). Only the profile knows the action. Select the active profile on the display page.

### Change a profile on the display page

1. In the **Gesture map**, select **Edit** next to a gesture. The action editor opens.
2. Select an action. Fill in its settings.
3. Optional: select the key field and press a key. That key then does the same action.
4. Select **Save**.

The map shows every gesture that the page knows. This includes custom gestures from the phone, after their first event. **Add a key** makes a key without a gesture.

Below the profile list:

- **New** makes a profile. A **Custom** profile has no built-in screen. It shows one button for each gesture, so that the mouse can also do each action.
- **Duplicate**, **Rename**, and **Delete** change the active profile.

Your profiles stay in the browser storage and in the cloud save. **Profiles file** downloads and loads them as JSON. **Use the repository file** goes back to `config/profiles.json`.

### Action types

Each profile type (module) has its own actions:

| Module | Actions |
|---|---|
| `panels` | `toggle`, `next`, `prev` |
| `flashcards` | `flip`, `knew`, `unknown`, `back` (undo) |
| `timer` | `toggle`, `add5`, `reset` |
| `custom` | none (use general actions) |

These general actions work in every profile:

| Type | What it does | Undo |
|---|---|---|
| `undo` | Undoes the last action that can be undone. | — |
| `message` | Shows text in large letters for some seconds. | No |
| `speak` | Speaks text (speech synthesis of the browser). | No |
| `sound` | Plays a tone. | No |
| `counter` | Adds to, subtracts from, sets, or resets a named counter. Counters show above the profile screen and save to the cloud. | Yes |
| `profile` | Switches to a profile (`next`, `previous`, or a profile id). | No |
| `webhook` | Sends a web request to a URL (IFTTT, Zapier, Make, n8n, a Supabase Edge Function, or any API). | No |
| `open` | Opens a link in a tab. A gesture is not a click, so allow pop-ups for the site first. | No |
| `app` | Sends a message on a `BroadcastChannel` to other pages of this site, for example a future version of the to-do app. | No |
| `room` | Sends a message to the relay room. Other Supabase clients that join the room get it. | No |
| `notify` | Shows a system notification. Allow notifications in the action editor first. | No |
| `copy` | Copies text to the clipboard. | No |
| `wait` | Waits some milliseconds (in a sequence). | No |
| sequence | Several actions in order. Each step can be any action. | The steps that can be undone |

### Placeholders

Text settings (message text, URL, body, and more) can use these placeholders:

| Placeholder | Value |
|---|---|
| `{{gesture}}` | Gesture id, for example `zigzag` |
| `{{label}}` | Gesture name, for example `Zig zag` |
| `{{confidence}}` | 0–1 |
| `{{time}}` / `{{timestamp}}` | ISO time / milliseconds |
| `{{profile}}` | Id of the active profile |
| `{{source}}` | `phone`, `keyboard`, `mouse`, … |
| `{{counter.NAME}}` | Value of a counter |
| `{{secret.NAME}}` | A value from the **Secrets** panel |

In a URL, the values are URL-encoded. In a JSON body, they are escaped for JSON strings.

### Secrets

Put API keys in the **Secrets** panel of the display page, not in an action. Use them as `{{secret.NAME}}`. Secrets stay in the browser storage of that PC only. They are not in the repository, in the profiles, or in the cloud save. On a new PC, add them again.

CAUTION: Load profiles only from files that you trust. A webhook action can send your secrets to its URL.

### Webhooks

The browser lets a page read the answer of another site only if that site allows it (CORS). Many services do not.

- If the service allows browsers, leave **no-cors** off. The page then reports an error answer.
- If the service blocks browsers (for example IFTTT), select **no-cors**. The page sends the request but cannot read the answer or send extra headers.
- For an API that needs a secret header, or that blocks no-cors requests, call a small Supabase Edge Function. Let the function call the API, and keep the key as a Supabase secret.

Example: an IFTTT webhook. Add the secret `ifttt_key` first.

```json
{
  "type": "webhook",
  "method": "GET",
  "url": "https://maker.ifttt.com/trigger/gesture/with/key/{{secret.ifttt_key}}?value1={{label}}&value2={{confidence}}",
  "noCors": true
}
```

Replace `gesture` in the URL with the event name of your IFTTT applet. The applet gets the values as `value1` and `value2`.

### Profile JSON

```json
{
  "id": "movement",
  "label": "Movement break (example)",
  "module": "custom",
  "gestures": {
    "circle": { "type": "counter", "name": "reps", "op": "add", "amount": 1 },
    "flick_right": [
      { "type": "speak", "text": "Next set" },
      { "type": "counter", "name": "sets", "op": "add", "amount": 1 },
      { "type": "counter", "name": "reps", "op": "reset" }
    ],
    "flick_left": { "type": "message", "text": "Reps: {{counter.reps}}, sets: {{counter.sets}}", "seconds": 4 },
    "twist": "undo"
  },
  "keys": { "r": { "type": "counter", "name": "reps", "op": "add", "amount": 1 }, "z": "undo" }
}
```

A gesture value can have one of three forms:
- A name: a module action or a general action without settings, for example `"undo"`.
- An object: a general action with settings.
- A list: a sequence.

`keys` uses the names of [KeyboardEvent.key](https://developer.mozilla.org/docs/Web/API/KeyboardEvent/key), for example `"ArrowRight"`, `" "` (Space), `"Enter"`, `"z"`. The **Advanced: edit as JSON** field in the action editor shows and accepts the same JSON.

## Cloud save

Browser storage is the main working copy. The cloud is the backup and the sync point between devices. The pages work without the cloud.

| Data | Page | Cloud file |
|---|---|---|
| Training examples and the gesture list | Phone | `training.json` |
| Recognition settings | Phone | `settings.json` |
| Gesture log | Display | `log.csv` |
| Action profiles | Display | `profiles.json` |
| Flashcard decks | Display | `decks.json` |
| Counters | Display | `counters.json` |

1. Open **Cloud save** on the page.
2. The first time, type a new passphrase two times and select **Set passphrase**. On other devices, type the passphrase and select **Unlock**.
3. Select **Save to cloud** or **Load from cloud**.

- The passphrase stays in the current tab only. If you select **Remember on this device**, the browser keeps it until you select **Lock**.
- The page saves when you select **End session**. It also saves quietly when the page goes to the background. It does not save after every gesture.
- If the browser copy and the cloud copy are different, the page shows both dates and asks which copy to keep.
- If the cloud is not available, the page shows a message and continues to work with browser storage only.

### Move your training to a new phone

1. On the old phone, unlock the cloud and select **Save to cloud**.
2. On the new phone, open the phone page, select **Start**, unlock the cloud, and select **Load from cloud**.

## Gesture log

The display page logs each gesture event: time, gesture, confidence, source, profile, action, and whether you undid it. Open **Gesture log** and select **Download log as CSV**.

## Develop and test

Run the recognition tests (Node 22 or later, no packages needed):

```bash
npm test
```

The tests read every `.json` file in `tests/fixtures/`. `synthetic.json` is generated data from `npm run fixtures`. For a test with your own movements, export your training data from the phone and put the file in `tests/fixtures/`. See `tests/fixtures/README.md`.

To try the pages on a computer, serve the folder and open the display page:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000/display/`. In a second tab, open the phone link with `&debug=1` at the end. The phone page then shows test buttons that send each gesture without motion. If `supabaseUrl` in `shared/config.js` is empty, the pages use a local test relay that works only between tabs of one browser.

## Add an input source later

A watch (Garmin Connect IQ), a webcam with MediaPipe, or a medicine-ball tracker can be added as another input source. The display page and the profiles stay the same. A new source only has to send the same event:

```json
{ "gesture": "circle", "confidence": 0.9, "time": 1733580000000, "source": "watch" }
```

- A source in a separate page or device joins the room with `connectRelay({ room, role: "watch" })` from `shared/relay.js` and calls `send(event)`. `send()` resolves with `{ delivered, reason, tries }`. To get confirmation and resend, give the event no `id`: the relay adds one.
- A source inside the display page (for example MediaPipe on the webcam) calls `handleGesture(event)` in `display/display.js` directly.

## Files

```
phone/          phone page: capture.js (sensors), feedback.js, phone.js
display/        display page: display.js, log.js, actions/ (panels, flashcards, timer, custom)
                custom-actions.js (action types, placeholders), action-runner.js, action-editor.js
recognition/    preprocess.js, dtw.js, recognizer.js (no browser code)
shared/         config.js, relay.js (connection, reconnect), delivery.js (confirmation, resend),
                relay-status.js, wake.js, cloud.js, sync.js, store.js, ui.js, csv.js, names.js
config/         recognition.json, profiles.json
content/        panels.json
decks/          sample.json, sample.csv
supabase/       setup.sql
tests/          recognition.test.js, actions.test.js, delivery.test.js, fixtures/
tools/          make-fixtures.mjs
vendor/         qrcode.mjs (MIT), README.md
```
