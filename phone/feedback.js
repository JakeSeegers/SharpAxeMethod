// Feedback on the phone: vibration where the browser supports it.
// Where it does not (iOS Safari), a screen flash and a short sound.
// The screen flash is shown in all cases.

let audio = null;
const canVibrate = typeof navigator.vibrate === "function";

/** Call from a tap handler (iOS lets a page play sound only after a tap). */
export function unlockAudio() {
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
  } catch {
    audio = null;
  }
}

function beep(freq, ms) {
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.15, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + ms / 1000);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + ms / 1000);
}

function flash(kind) {
  const f = document.getElementById("flash");
  if (!f) return;
  f.dataset.kind = kind;
  f.classList.remove("on");
  void f.offsetWidth; // restart the animation
  f.classList.add("on");
}

/** kind: "ok" (gesture sent or example saved), "reject" (no gesture), "start" (recording), "alarm" (the focus timer finished) */
export function feedback(kind) {
  if (kind === "alarm") {
    flash("ok");
    if (canVibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    [0, 250, 500].forEach((t) => setTimeout(() => beep(880, 160), t));
    return;
  }
  if (kind !== "start") flash(kind);
  if (canVibrate) {
    navigator.vibrate(kind === "ok" ? 60 : kind === "reject" ? [30, 60, 30] : 15);
  } else if (kind === "ok") beep(880, 120);
  else if (kind === "reject") beep(220, 180);
}

export const vibrationSupported = canVibrate;
