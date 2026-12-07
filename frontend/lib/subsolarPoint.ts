/** Approximate apparent solar coordinates and GMST, using UTC as an approximation of UT1.
 * https://aa.usno.navy.mil/faq/sun_approx
 * https://aa.usno.navy.mil/faq/GAST
 * Returns radians, with longitude positive east.
 */
export function subsolarPoint(utcMs: number) {
  const radians = Math.PI / 180;
  const days = (utcMs - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const anomaly = (357.529 + 0.98560028 * days) * radians;
  const meanLongitude = 280.459 + 0.98564736 * days;
  const solarLongitude = (meanLongitude + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly)) * radians;
  const obliquity = (23.439 - 0.00000036 * days) * radians;
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(solarLongitude), Math.cos(solarLongitude));
  const siderealTime = ((18.697375 + 24.065709824279 * days) % 24) * 15 * radians;
  const longitude = rightAscension - siderealTime;
  return {
    longitude: Math.atan2(Math.sin(longitude), Math.cos(longitude)),
    latitude: Math.asin(Math.sin(obliquity) * Math.sin(solarLongitude)),
  };
}
