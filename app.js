const STORAGE_KEY = "jaga-layar-timers-v1";
const DOUBLE_TAP_DELAY = 280;
const cards = [...document.querySelectorAll(".timer-card")];
const wakeStatus = document.querySelector("#wake-status");
const wakeLabel = document.querySelector("#wake-label");
const compatNote = document.querySelector("#compat-note");
const timers = new Map();
const clickTimers = new Map();

let wakeLock = null;
let wakeLockRequest = null;
let wakeLockFailed = false;
let audioContext = null;
let alarmOscillators = new Map();
let vibrateInterval = null;

function durationFor(card) {
  return Number(card.dataset.minutes) * 60_000;
}

function formatTime(milliseconds) {
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function persistTimers() {
  const saved = [...timers.entries()].map(([minutes, timer]) => [minutes, timer]);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

function updateCard(card, timer, now = Date.now()) {
  const duration = durationFor(card);
  const remaining = timer.status === "running" ? Math.max(0, timer.endsAt - now) : duration;
  const progress = timer.status === "running" ? 1 - remaining / duration : timer.status === "alarming" ? 1 : 0;
  const heat = 150 - progress * 132;
  card.style.setProperty("--progress", `${Math.min(100, progress * 100)}%`);
  card.style.setProperty("--heat", String(heat));
  card.classList.toggle("is-running", timer.status === "running");
  card.classList.toggle("is-alarming", timer.status === "alarming");

  const stateLabel = card.querySelector(".timer-state");
  const timeLabel = card.querySelector(".timer-time");
  stateLabel.textContent = timer.status === "running" ? "BERJALAN" : timer.status === "alarming" ? "ALARM" : "SIAP";
  timeLabel.textContent = timer.status === "running" ? formatTime(remaining) : timer.status === "alarming" ? "00:00" : formatTime(duration);
  card.setAttribute("aria-label", timer.status === "running"
    ? `Timer ${card.dataset.minutes} menit, tersisa ${timeLabel.textContent}. Ketuk untuk berhenti. Ketuk dua kali untuk reset.`
    : timer.status === "alarming"
      ? `Alarm timer ${card.dataset.minutes} menit berbunyi. Ketuk untuk menghentikan alarm.`
      : `Mulai timer ${card.dataset.minutes} menit`);
}

function render() {
  const now = Date.now();
  let changed = false;
  for (const card of cards) {
    const timer = timers.get(card.dataset.minutes);
    if (timer.status === "running" && timer.endsAt <= now) {
      timer.status = "alarming";
      timer.endsAt = 0;
      changed = true;
      startAlarm(card.dataset.minutes);
    }
    updateCard(card, timer, now);
  }
  if (changed) persistTimers();
  syncWakeLock();
}

function stopAlarm(minutes) {
  const oscillator = alarmOscillators.get(minutes);
  if (oscillator) {
    try { oscillator.stop(); } catch (error) {
      if (error.name !== "InvalidStateError") throw error;
    }
    alarmOscillators.delete(minutes);
  }
  if (alarmOscillators.size === 0 && vibrateInterval !== null) {
    clearInterval(vibrateInterval);
    vibrateInterval = null;
    if ("vibrate" in navigator) navigator.vibrate(0);
  }
}

async function ensureAudioContext() {
  if (!("AudioContext" in window || "webkitAudioContext" in window)) return null;
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!audioContext) audioContext = new Context();
  if (audioContext.state === "suspended") await audioContext.resume();
  return audioContext;
}

async function startAlarm(minutes) {
  if (alarmOscillators.has(minutes)) return;
  try {
    const context = await ensureAudioContext();
    if (context) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 880;
      gain.gain.value = 0.0001;
      oscillator.connect(gain);
      gain.connect(context.destination);
      const now = context.currentTime;
      for (let index = 0; index < 8; index += 1) {
        const start = now + index * 0.48;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.025);
        gain.gain.setValueAtTime(0.18, start + 0.25);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.29);
      }
      oscillator.start(now);
      oscillator.stop(now + 8 * 0.48);
      oscillator.onended = () => {
        if (alarmOscillators.get(minutes) === oscillator) {
          alarmOscillators.delete(minutes);
          if (timers.get(minutes)?.status === "alarming") startAlarm(minutes);
        }
      };
      alarmOscillators.set(minutes, oscillator);
    }
  } catch (error) {
    console.error("Tidak dapat memutar bunyi alarm:", error);
  }

  if ("vibrate" in navigator && vibrateInterval === null) {
    navigator.vibrate([300, 180, 300]);
    vibrateInterval = setInterval(() => navigator.vibrate([300, 180, 300]), 1100);
  }
}

function isActive(timer) {
  return timer.status === "running" || timer.status === "alarming";
}

function stopTimer(minutes) {
  const timer = timers.get(minutes);
  stopAlarm(minutes);
  timer.status = "idle";
  timer.endsAt = 0;
  persistTimers();
  render();
}

function resetTimer(minutes) {
  const timer = timers.get(minutes);
  stopAlarm(minutes);
  timer.status = "idle";
  timer.endsAt = 0;
  persistTimers();
  render();
}

function startTimer(minutes) {
  wakeLockFailed = false;
  const timer = timers.get(minutes);
  timer.status = "running";
  timer.endsAt = Date.now() + durationFor(cards.find((card) => card.dataset.minutes === minutes));
  persistTimers();
  render();
}

function handleSingleTap(minutes) {
  if (isActive(timers.get(minutes))) stopTimer(minutes);
  else startTimer(minutes);
}

function handleTap(minutes) {
  const pending = clickTimers.get(minutes);
  if (pending) {
    clearTimeout(pending);
    clickTimers.delete(minutes);
    resetTimer(minutes);
    return;
  }
  const timeout = setTimeout(() => {
    clickTimers.delete(minutes);
    handleSingleTap(minutes);
  }, DOUBLE_TAP_DELAY);
  clickTimers.set(minutes, timeout);
}

async function syncWakeLock() {
  const active = [...timers.values()].some(isActive);
  if (active && "wakeLock" in navigator && document.visibilityState === "visible" && !wakeLock && !wakeLockRequest && !wakeLockFailed) {
    wakeLockRequest = navigator.wakeLock.request("screen").then(async (lock) => {
      if (![...timers.values()].some(isActive) || document.visibilityState !== "visible") {
        await lock.release();
        return;
      }
      wakeLock = lock;
      wakeLock.addEventListener("release", () => {
        wakeLock = null;
        updateWakeStatus();
        if (document.visibilityState === "visible") syncWakeLock();
      });
    }).catch((error) => {
      wakeLockFailed = true;
      console.warn("Screen Wake Lock tidak tersedia:", error);
    }).finally(() => {
      wakeLockRequest = null;
      updateWakeStatus();
    });
    await wakeLockRequest;
  } else if (!active && wakeLock) {
    await wakeLock.release();
    wakeLock = null;
  }
  updateWakeStatus();
}

function updateWakeStatus() {
  const active = [...timers.values()].some(isActive);
  const locked = Boolean(wakeLock);
  wakeStatus.classList.toggle("is-active", locked);
  wakeLabel.textContent = locked ? "Layar tetap menyala" : active ? wakeLockFailed ? "Wake lock tidak tersedia" : "Menjaga layar..." : "Layar siap dijaga";
}

function restoreTimers() {
  for (const card of cards) timers.set(card.dataset.minutes, { status: "idle", endsAt: 0 });
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    for (const [minutes, timer] of saved) {
      if (!timers.has(String(minutes)) || !timer || !["running", "alarming", "idle"].includes(timer.status)) continue;
      const restored = { status: timer.status, endsAt: Number(timer.endsAt) || 0 };
      if (restored.status === "running" && restored.endsAt <= Date.now()) {
        restored.status = "alarming";
        restored.endsAt = 0;
      }
      timers.set(String(minutes), restored);
    }
  } catch (error) {
    console.warn("Data timer tersimpan tidak dapat dibaca:", error);
  }

  for (const [minutes, timer] of timers) {
    if (timer.status === "alarming") startAlarm(minutes);
  }
  persistTimers();
  render();
}

cards.forEach((card) => {
  card.addEventListener("click", () => {
    ensureAudioContext().catch((error) => console.warn("Audio alarm tidak dapat diaktifkan:", error));
    handleTap(card.dataset.minutes);
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") wakeLockFailed = false;
  render();
  if (document.visibilityState === "visible") {
    for (const [minutes, timer] of timers) {
      if (timer.status === "alarming") startAlarm(minutes);
    }
  }
});

window.addEventListener("pageshow", render);

if (!("wakeLock" in navigator)) {
  compatNote.textContent = "Browser ini tidak mendukung Screen Wake Lock. Gunakan browser terbaru melalui HTTPS; timer tetap berjalan selama halaman terbuka.";
} else {
  compatNote.textContent = "Tetap buka aplikasi agar alarm berbunyi tepat waktu. Browser tidak dapat mencegah aplikasi ditutup paksa.";
}

restoreTimers();
setInterval(render, 250);

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("./service-worker.js").catch((error) => {
    console.warn("Service worker tidak dapat didaftarkan:", error);
  });
}
