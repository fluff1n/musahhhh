import { getAllLikedTracks, getTopTracks, searchTracks, type Track } from './spotify'

// "Make a mix": Spotify's recommendations endpoint is not available to Development Mode apps,
// so the mix is built here from your own top tracks, liked songs, and keyword searches.

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'for', 'with', 'to', 'in', 'on', 'my', 'me', 'some',
  'music', 'songs', 'song', 'playlist', 'mix', 'vibe', 'like', 'that', 'feel', 'feels', 'i',
])

// A few mood words expand into better search terms.
const MOOD_TERMS: Record<string, string[]> = {
  chill: ['chill', 'acoustic', 'lofi'],
  relaxed: ['chill', 'acoustic'],
  sad: ['sad', 'melancholy', 'slow'],
  happy: ['happy', 'feel good', 'upbeat'],
  hype: ['workout', 'energy', 'party'],
  workout: ['workout', 'energy'],
  focus: ['focus', 'instrumental', 'ambient'],
  night: ['night', 'late night'],
  summer: ['summer', 'sun'],
  rainy: ['rain', 'mellow'],
  romantic: ['love', 'romantic'],
}

export interface MixResult {
  name: string
  description: string
  tracks: Track[]
  notes: string[] // friendly notes, e.g. "Search results were limited"
}

export function extractKeywords(vibe: string): string[] {
  const words = vibe
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w))

  const terms = new Set<string>()
  for (const w of words) {
    terms.add(w)
    for (const extra of MOOD_TERMS[w] ?? []) terms.add(extra)
  }
  // Keep the search budget small: each search is one API call.
  return [...terms].slice(0, 4)
}

function matchesKeywords(track: Track, keywords: string[]): number {
  const haystack = [
    track.name,
    track.album?.name ?? '',
    ...(track.artists ?? []).map((a) => a.name),
  ]
    .join(' ')
    .toLowerCase()
  return keywords.filter((k) => haystack.includes(k)).length
}

export async function buildMix(vibe: string): Promise<MixResult> {
  const keywords = extractKeywords(vibe)
  const notes: string[] = []

  const [topRes, likedRes, ...searchRes] = await Promise.allSettled([
    getTopTracks(50),
    getAllLikedTracks(300),
    ...keywords.map((k) => searchTracks(k, 10)),
  ])

  const top = topRes.status === 'fulfilled' ? topRes.value : []
  const liked = likedRes.status === 'fulfilled' ? likedRes.value : []
  const searched: Track[] = []
  searchRes.forEach((r) => {
    if (r.status === 'fulfilled') searched.push(...r.value)
  })

  // If every source failed, surface the first real error so the UI can explain it.
  const sources = [topRes, likedRes, ...searchRes]
  if (sources.every((s) => s.status === 'rejected')) {
    throw (sources[0] as PromiseRejectedResult).reason
  }
  if (topRes.status === 'rejected') notes.push("Couldn't read your top tracks, so the mix leans on other sources.")
  if (likedRes.status === 'rejected') notes.push("Couldn't read your liked songs right now.")
  if (searchRes.some((r) => r.status === 'rejected')) notes.push('Some searches failed, so the mix may be smaller.')

  const topIds = new Set(top.map((t) => t.uri))
  const likedIds = new Set(liked.map((t) => t.uri))
  const searchedIds = new Set(searched.map((t) => t.uri))

  const pool = new Map<string, Track>()
  for (const t of [...top, ...liked, ...searched]) {
    if (t?.uri && !pool.has(t.uri)) pool.set(t.uri, t)
  }

  const scored = [...pool.values()].map((track) => {
    let score = 0
    if (topIds.has(track.uri)) score += 3
    if (likedIds.has(track.uri)) score += 2
    if (searchedIds.has(track.uri)) score += 1
    score += matchesKeywords(track, keywords) * 2
    return { track, score }
  })

  // Sort by score, then keep at most 3 songs per artist so the mix feels varied.
  scored.sort((a, b) => b.score - a.score)
  const perArtist = new Map<string, number>()
  const picked: Track[] = []
  for (const { track } of scored) {
    const artist = track.artists?.[0]?.id ?? track.artists?.[0]?.name ?? 'unknown'
    const count = perArtist.get(artist) ?? 0
    if (count >= 3) continue
    perArtist.set(artist, count + 1)
    picked.push(track)
    if (picked.length >= 30) break
  }

  if (picked.length === 0) {
    throw new Error("We couldn't find songs for that vibe. Try different words, or add some liked songs first.")
  }
  if (picked.length < 10) {
    notes.push("Your library didn't have many matches, so this mix is short. Try broader words.")
  }

  const shownName = vibe.trim().slice(0, 60) || 'My mix'
  return {
    name: `Mix: ${shownName}`,
    description: `Made in Musahhhh from your top tracks, liked songs and "${vibe.trim()}"`,
    tracks: picked,
    notes,
  }
}
