import type { DateMarkerLabel } from '@/hooks/useDateMarkers';

export function DateMarkerTag({ label }: { label: DateMarkerLabel }) {
  return (
    <span
      className="date-marker"
      data-date-marker={label.kind}
      data-date-marker-glyph={label.glyph}
      role="img"
      title={label.title}
      aria-label={label.title}
    />
  );
}
