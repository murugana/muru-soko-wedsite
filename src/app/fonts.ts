/** Self-hosted fonts from @fontsource (no network font fetching). Latin subset, only weights in use. */
import localFont from "next/font/local";

// next/font needs literal paths (no helpers/templates).
export const serif = localFont({
  src: [
    { path: "../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-400-italic.woff2", weight: "400", style: "italic" },
    { path: "../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-cormorant",
  display: "swap",
  fallback: ["Georgia", "Times New Roman", "serif"],
});

export const script = localFont({
  src: "../../node_modules/@fontsource/pinyon-script/files/pinyon-script-latin-400-normal.woff2",
  weight: "400",
  variable: "--font-pinyon",
  display: "swap",
  fallback: ["cursive"],
  preload: true,
});

export const tamil = localFont({
  src: "../../node_modules/@fontsource/noto-serif-tamil/files/noto-serif-tamil-tamil-400-normal.woff2",
  weight: "400",
  variable: "--font-tamil",
  display: "swap",
  preload: false,
});
