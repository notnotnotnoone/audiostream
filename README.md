# Audiostream

Hear your PC through your phone. No phone app, no sign-up: https://audiostream-app.vercel.app

<img src="docs/readme/hero.png" alt="The Audiostream PC page with a QR code beside the phone's Playing from your PC screen" width="860">

There are two ways to send the sound. The phone always uses the same page, `/listen`.

| | Website | PC app |
|---|---|---|
| Start | Open the site in Chrome or Edge, share your sound, scan the code | Run `Audiostream.exe`, scan the code |
| Sound sent | Opus, 256 kbps | Raw, about 3 Mbps |
| How they find each other | Sealed notes held for a minute by a tiny serverless function | Everything is in the code; no server |
| PC speakers | You turn them down (to 0, not muted) | Turned down for you |

Sound goes straight from the PC to the phone over the home network.

## What it looks like

The phone page is a live view of the stream: a 3D sound landscape, delay held in reserve, the notes playing, stereo width, every 2.5 ms piece of sound, Wi-Fi arrivals, timing spread and the mix. It works in light and dark, and the Fast-to-Smooth slider sets how much sound the phone keeps in reserve to ride out Wi-Fi freezes.

<img src="docs/readme/phone.png" alt="The Audiostream phone page in light and dark themes, showing Sound, Delay, Notes, Stereo, Every piece of sound, Wi-Fi, Timing and The mix" width="620">

## How it works

- Sound travels as 400 pieces a second, 2.5 ms each. Every piece also carries a copy of the one from 20 ms earlier, so the phone can rescue a piece lost on Wi-Fi.
- The phone holds sound in reserve, so it runs behind the PC. Fast-to-Smooth sets how much it holds: Smooth adds delay to survive more Wi-Fi trouble, Fast keeps it low.
- The page draws the sound that is actually playing: the 3D landscape, delay dots, notes, stereo width, Wi-Fi arrivals and timing.

On the phone, tap the title five times for details. On Windows, `Audiostream.exe -log` writes what happens to `%AppData%\Audiostream\audiostream.log`.
