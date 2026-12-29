/** UTC as '2026-04-08T12:34:56', the desktop's format for updated_at. Sync compares these as text. */
export const utcNow = (now = new Date()) => now.toISOString().slice(0, 19);

/** Local time as '2026-04-08 18:04:56', the desktop's format for when something happened. */
export const localNow = (now = new Date()) => utcNow(new Date(now.getTime() - now.getTimezoneOffset() * 60_000)).replace('T', ' ');
