# Stay Awake Timer

A lightweight installable PWA with six independent countdown timers, repeating alarms, and Screen Wake Lock support.

## Run locally

Serve this directory over HTTPS, or use `http://localhost` for local testing:

```sh
python3 -m http.server 8080
```

Open `http://localhost:8080` in a supported browser. Install it from the browser menu to use it as a PWA. Screen Wake Lock requires a supported browser and a secure context (HTTPS, or localhost).

## Use

- Tap a timer to start it. Each duration runs independently and can run in parallel.
- Tap a running timer to stop and reset it; tap an alarming timer to silence it.
- Double-tap a timer to reset it.
- The screen wake lock is requested while at least one timer is running or alarming.

The app uses a repeating synthesized tone and device vibration where supported. Browser and operating-system policies may suspend web apps or audio when backgrounded; a PWA cannot prevent an operating system from force-closing it.
