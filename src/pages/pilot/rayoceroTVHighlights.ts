// Guarda los MP4 verticales en public/highlights y agrega los nombres en el orden de reproducciÃ³n.
// Cada pÃ¡gina reÃºne hasta cuatro clips. Los clips se reproducen en silencio.
export const TV_HIGHLIGHTS: Readonly<Record<string, {
  secondsPerPage: number;
  files: readonly string[];
}>> = {
  'FVP1-VALENCIA-2026': {
    secondsPerPage: 20,
    files: [
      'DSC_0085.mp4',
      'DSC_0185.mp4',
      'DSC_0557.mp4',
      'DSC_0668.mp4',
    ],
  },
};
