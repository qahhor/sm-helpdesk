import * as z from 'zod';

const track = z.array(z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,32}$/),
  text: z.string().trim().min(1).max(500),
  from: z.int().nonnegative(), to: z.int().positive(),
})).max(100);
const stereo = z.strictObject({
  duration: z.int().positive().max(86400),
  staffTrack: z.union([z.literal(0), z.literal(1)]),
  verified: z.literal(true),
  tracks: z.tuple([track, track]),
});

/** Размеченные дорожки после распознавания. При смешанной речи нет доказуемой персональной оценки. */
export function separateTracks(input: unknown) {
  const parsed = stereo.safeParse(input);
  if (!parsed.success) return null;
  const { tracks, staffTrack, duration } = parsed.data;
  const lines = tracks.flatMap((entries, index) => entries.map((entry) => ({
    ...entry, speaker: index === staffTrack ? 'staff' as const : 'client' as const,
  }))).sort((a, b) => a.from - b.from);
  if (new Set(lines.map((l) => l.id)).size !== lines.length ||
    lines.some((l, i) => l.to <= l.from || l.to > duration || l.from < (lines[i - 1]?.to ?? 0))) return null;
  return lines;
}
