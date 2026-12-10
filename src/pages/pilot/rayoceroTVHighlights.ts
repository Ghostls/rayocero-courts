// Guarda los MP4 verticales en public/highlights y agrega los nombres en el orden de reproducciÃƒÂ³n.
// Cada pÃƒÂ¡gina reÃƒÂºne hasta cuatro clips. Los clips se reproducen en silencio.
export const TV_HIGHLIGHTS: Readonly<Record<string, {
  secondsPerPage: number;
  files: readonly string[];
}>> = {
  'FVP1-VALENCIA-2026': {
    secondsPerPage: 20,
    files: [
      'DSC_0085-led.mp4',
      'DSC_0185-led.mp4',
      'DSC_0557-led.mp4',
      'DSC_0668-led.mp4',
    ],
  },
};
