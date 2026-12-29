/** UTC as '2026-04-08T12:34:56', the desktop's format for updated_at. Sync compares these as text. */
export const utcNow = (now = new Date()) => now.toISOString().slice(0, 19);
