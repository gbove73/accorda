export type PitchTrack = {
  notes: number[];
  note: number;
  measuredAt: number;
  pendingNote?: number;
};

export function stabilizePitch(
  previous: PitchTrack | null,
  note: number,
  confidence: number,
  measuredAt: number,
): PitchTrack {
  if (!previous || measuredAt - previous.measuredAt > 250) {
    return { notes: [note], note, measuredAt };
  }

  const jump = Math.abs(note - previous.note);
  if (jump >= 0.65) {
    const confirmed = previous.pendingNote !== undefined &&
      Math.abs(note - previous.pendingNote) < 0.35;
    if (confirmed) return { notes: [note], note, measuredAt };
    return { ...previous, pendingNote: note };
  }

  const notes = [...previous.notes.slice(-2), note];
  const sorted = [...notes].sort((left, right) => left - right);
  const target = sorted.length === 2 ? (sorted[0] + sorted[1]) / 2
    : sorted[Math.floor(sorted.length / 2)];
  const change = Math.abs(target - previous.note);
  const timeConstant = change >= 0.08 ? 38 : confidence >= 0.88 ? 65 : 95;
  const elapsed = Math.max(1, measuredAt - previous.measuredAt);
  const weight = -Math.expm1(-elapsed / timeConstant);
  return { notes, note: previous.note + (target - previous.note) * weight, measuredAt };
}
