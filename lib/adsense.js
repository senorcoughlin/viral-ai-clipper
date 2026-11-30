// Public AdSense / AdMob publisher ID. Override or disable with
// NEXT_PUBLIC_ADSENSE_CLIENT (an empty value turns the tags off).
const fromEnv = process.env.NEXT_PUBLIC_ADSENSE_CLIENT;
export const ADSENSE_CLIENT = (fromEnv === undefined ? 'ca-pub-6410757505384178' : fromEnv).trim();

export function isAdSenseEnabled() {
  return /^ca-pub-\d+$/.test(ADSENSE_CLIENT);
}

// Display unit IDs, filled after the units are created in the AdSense UI.
export const ADSENSE_SLOTS = {
  homeMid: (process.env.NEXT_PUBLIC_ADSENSE_SLOT_HOME_MID || '').trim(),
  homeLower: (process.env.NEXT_PUBLIC_ADSENSE_SLOT_HOME_LOWER || '').trim(),
  guide: (process.env.NEXT_PUBLIC_ADSENSE_SLOT_GUIDE || '').trim(),
};
