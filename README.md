# Sharp Axe Method

This repository has two parts on one GitHub Pages site:

- **The to-do app** at `/` (`index.html`). For its Google Drive setup, see `GOOGLE-SETUP.md`.
- **Gesture study** at `/phone/` and `/display/`. You move your phone in the air, and a page on your PC does an action. This README is about this part.

Site: `https://jakeseegers.github.io/SharpAxeMethod/`

## How gesture study works

1. The **display page** (`/display/`) opens on the PC. It shows a room code and a QR code.
2. The **phone page** (`/phone/`) reads the accelerometer and the gyroscope. While you hold the large area on the screen, it records one gesture. When you release, it recognizes the gesture on the phone.
3. The phone sends only the gesture name through **Supabase Realtime Broadcast**, for example `{ "gesture": "circle", "confidence": 0.91, "time": 1733580000000, "source": "phone" }`. It never sends raw sensor data.
4. The display page does the action of the active profile, for example "open the panel".

The PC needs only a web browser. Mouse and keyboard continue to work at the same time as gestures.

| Gesture | Panels | Flashcards | Timer |
|---|---|---|---|
| Circle (one full loop) | Open / close the section | Flip | Start / pause |
| Flick right | Next section | Knew it | +5 minutes |
| Flick left | Previous section | Did not know it | Reset |
| Twist (roll the wrist) | Undo | Back (undo) | Undo |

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

The room code protects the live relay. Anyone who knows your room code can send gestures to your display page while it is open. Each opening of the display page makes a new random code of 10 characters.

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
- Both show a green flash for a sent gesture and a red flash for a rejected one.

The display page shows the gesture name and the confidence for one second.

A gesture is sent only if all of these conditions are true:

- You held the area during the gesture.
- The confidence is at or above the minimum (60% by default).
- The cooldown after the last gesture has ended (500 ms by default).

The phone keeps the screen on while the page is open, where the browser supports the Screen Wake Lock API. The top of the phone page shows the sample rate that the phone actually delivers.

To end a session, select **End session**. If the cloud is unlocked, the page saves to the cloud first.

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

The examples stay in the browser storage of the phone. **Export JSON** saves a backup file. **Import JSON** adds the examples from a file or replaces your examples with them.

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
| Gesture → action maps and keyboard keys | `config/profiles.json` |
| Panel sections | `content/panels.json` |
| Sample flashcard deck | `decks/sample.json` |

### Change the profiles

A profile maps each gesture name to an action. The gesture names stay general (`circle`, `flick_right`, `flick_left`, `twist`). Only the profile knows the action.

```json
{
  "id": "flashcards",
  "label": "Flashcards",
  "module": "flashcards",
  "gestures": { "circle": "flip", "flick_right": "knew", "flick_left": "unknown", "twist": "back" },
  "keys": { " ": "flip", "ArrowRight": "knew", "ArrowLeft": "unknown", "z": "back" }
}
```

| Module | Actions |
|---|---|
| `panels` | `toggle`, `next`, `prev`, `undo` |
| `flashcards` | `flip`, `knew`, `unknown`, `back` |
| `timer` | `toggle`, `add5`, `reset`, `undo` |

`keys` uses the names of [KeyboardEvent.key](https://developer.mozilla.org/docs/Web/API/KeyboardEvent/key), for example `"ArrowRight"`, `" "` (Space), `"Enter"`, `"z"`.

You can change profiles in two ways:

- Edit `config/profiles.json` and merge to `main`.
- On the display page, open **Profiles file** and select **Load profiles JSON**. The page keeps this copy in the browser and in the cloud save. **Use the repository file** goes back to `config/profiles.json`.

### Flashcard decks

On the display page, select the **Flashcards** profile. Then select **Load deck (JSON or CSV)**.

- JSON: `{ "name": "My deck", "cards": [ { "front": "Question", "back": "Answer" } ] }`
- CSV: a header line `front,back`, then one card on each line. See `decks/sample.csv`.

## Cloud save

Browser storage is the main working copy. The cloud is the backup and the sync point between devices. The pages work without the cloud.

| Data | Page | Cloud file |
|---|---|---|
| Training examples | Phone | `training.json` |
| Recognition settings | Phone | `settings.json` |
| Gesture log | Display | `log.csv` |
| Action profiles | Display | `profiles.json` |
| Flashcard decks | Display | `decks.json` |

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

- A source in a separate page or device joins the room with `connectRelay({ room, role: "watch" })` from `shared/relay.js` and calls `send(event)`.
- A source inside the display page (for example MediaPipe on the webcam) calls `handleGesture(event)` in `display/display.js` directly.

## Files

```
phone/          phone page: capture.js (sensors), feedback.js, phone.js
display/        display page: display.js, log.js, actions/ (panels, flashcards, timer)
recognition/    preprocess.js, dtw.js, recognizer.js (no browser code)
shared/         config.js, relay.js, cloud.js, sync.js, store.js, ui.js, csv.js
config/         recognition.json, profiles.json
content/        panels.json
decks/          sample.json, sample.csv
supabase/       setup.sql
tests/          recognition.test.js, fixtures/
tools/          make-fixtures.mjs
vendor/         qrcode.mjs (MIT), README.md
```
