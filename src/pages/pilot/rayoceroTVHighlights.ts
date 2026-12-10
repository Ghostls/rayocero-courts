// Guarda los MP4 verticales en public/highlights y agrega los nombres en el orden de reproducción.
// Cada página reúne hasta cuatro clips. Los clips se reproducen en silencio.
export const TV_HIGHLIGHTS: Readonly<Record<string, {
  secondsPerPage: number;
  files: readonly string[];
}>> = {
  'FVP1-VALENCIA-2026': {
    secondsPerPage: 10,
    files: [
      'DSC_0085-tv10.mp4',
      'DSC_0185-tv10.mp4',
      'DSC_0557-tv10.mp4',
      'DSC_0668-tv10.mp4',
    ],
  },
};
