// Public settings for the app. A Spotify Client ID is public by design,
// but the Client SECRET must never appear anywhere in this project.
export const APP_NAME = 'Musahhhh'

export const SPOTIFY_CLIENT_ID = '74a1e6ca6e704b5cb1201f380e783c06'

export const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-library-read',
  'user-library-modify',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-recently-played',
  'user-top-read',
  'playlist-modify-private',
  'playlist-modify-public',
]

// The redirect URI must match one of the Redirect URIs in the Spotify dashboard EXACTLY.
// Local dev (root site):  http://127.0.0.1:5173        (no trailing slash, as saved in the dashboard)
// GitHub Pages (repo):    https://<your-user>.github.io/<repo-name>/   (trailing slash, as the site path)
// The value is built from the page address, so both work without code changes.
export function getRedirectUri(): string {
  const base = import.meta.env.BASE_URL
  if (base === '/') return window.location.origin
  return window.location.origin + base
}
