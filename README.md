# Musahhhh

A personal Spotify player that runs in your browser. There is no server: it's a static web app. You log in with your own Spotify Premium account.

- **On a Mac:** the browser itself plays music (Spotify Web Playback SDK).
- **On an iPhone:** the app remote-controls another Spotify device (your phone's Spotify app or your Mac). iPhone browsers stop audio when the screen locks, so the app never plays audio on the iPhone itself.

---

## 1. Run it on your Mac

You need Node.js (version 20 or newer). Check with `node -v`. If it's missing, install it from nodejs.org.

Open Terminal in this project folder, then run:

```bash
npm install
```

Start the app:

```bash
npm run dev
```

Open **http://127.0.0.1:5173/** in Chrome or Safari. Use `127.0.0.1`, not `localhost`. Spotify only accepts that address for local testing.

Press `Ctrl + C` in Terminal to stop the app.

---

## 2. Use it on your iPhone (local testing)

Your iPhone can't open `127.0.0.1` on your Mac, so for iPhone testing use the GitHub Pages version (section 3).

---

## 3. Put it on GitHub Pages (so your iPhone can open it)

You need a GitHub account and a repository for this project. Create one named something like `musahhhh`, with no spaces.

**Step A: Set the path.** GitHub Pages serves the app from `https://<your-username>.github.io/<repo-name>/`. Build with that repo name:

```bash
BASE_PATH=/<repo-name>/ npm run build
```

Replace `<repo-name>` with your repository name, keeping both slashes. For example, `BASE_PATH=/musahhhh/ npm run build`.

**Step B: Push the code.**

```bash
git init
git add .
git commit -m "Initial version"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

**Step C: Turn on Pages.** On GitHub, open your repository, go to **Settings → Pages**. Under **Build and deployment**, set **Source** to **GitHub Actions**. Then add a workflow file (see the tip below).

> **Tip:** Easiest way: ask Claude Code to "add a GitHub Pages deploy workflow". It will create `.github/workflows/deploy.yml`, which builds with `BASE_PATH=/<repo-name>/` and publishes `dist/`.

**Step D: Add the live address to Spotify.** In the Spotify Developer Dashboard, open your app's settings and add this as a **second Redirect URI**, with the trailing slash:

```
https://<your-username>.github.io/<repo-name>/
```

Click **Save**. Without this, login on the live site fails with "redirect_uri: Not matching configuration."

**Step E: Open it on iPhone.** Open the live address in Safari, tap the **Share** button, then **Add to Home Screen**. The app opens like a native app.

---

## 4. Customize the look

Everything you're likely to change is in `src/styles.css`, at the top, under `:root`:

| Setting | What it does |
| --- | --- |
| `--bg`, `--surface-1`, `--surface-2` | Matte black background and card colours |
| `--accent` and `--accent-glow` | The single red accent colour and its glow |
| `--carbon-opacity` | Carbon fiber texture strength. `0` is off. Try `0.03` to `0.12` |
| `--glass-bg`, `--glass-border`, `--radius` | Frosted glass look, border, and corner size |
| `--shadow` | Soft shadow under cards |

The ambient glow behind Now Playing is taken from the album cover automatically. Its strength is set in `.now-glow` (`opacity`) inside `src/styles.css`.

To change the app name or the Spotify Client ID, edit `src/config.ts`. The Client ID is not a secret. **Never put the Client Secret anywhere in this project.** This app doesn't use it.

---

## 5. Troubleshooting

| Message you see | What to do |
| --- | --- |
| `redirect_uri: Not matching configuration` | The address in your browser must match a Redirect URI in the Spotify Dashboard exactly. See the "Redirect address in use" line under **You** in the app. |
| "Playing music in the browser needs a Spotify Premium account." | Your account must have Premium. |
| "No active device found" | Open the Spotify app on your phone or computer, start any song for a moment, then tap **Retry**. |
| "Spotify won't allow that..." (403) | Your Spotify account must be on the app's user list in the Developer Dashboard (User Management). |
| "Spotify asked us to slow down" (429) | Wait the number of seconds shown, then try again. |
| Session ended | Tap **Log in with Spotify** again. |

## Limits in Development Mode

Spotify restricts apps in Development Mode, so this app does not use:

- Recommendations, audio features, related artists, or 30-second preview clips
- Browse and featured-playlist endpoints

Instead, "Make a mix" builds its playlist from your top tracks, liked songs, and search results.
