/** One hour of weather. Values can be null: Open-Meteo leaves gaps when a model has no data. */
export interface WeatherHour {
  /** Start of the hour, unix ms (UTC). */
  time: number;
  /** Readings at `time`. */
  temperatureC: number | null;
  /** Total rain from `time` to `time` + 1h (the server shifts Open-Meteo's preceding-hour sum). */
  precipitationMm: number | null;
  windKmh: number | null;
  humidityPct: number | null;
}

export interface WeatherResponse {
  /** Centre of the weather cell this forecast is for (see weatherCell). */
  lat: number;
  lon: number;
  hours: WeatherHour[];
  /**
   * The cell's offset from UTC, for showing days and hours in the spot's own local time.
   * One value for the whole forecast, so a DST change inside the week shifts labels by an hour.
   */
  utcOffsetSeconds: number;
  /** ISO timestamp of when the data was fetched from upstream. */
  fetchedAt: string;
  /** True when upstream failed and we fell back to an expired cache entry. */
  stale: boolean;
}

/** Cells per degree: 10 gives 0.1° cells (~11 km), close to the forecast models' own grid. */
const WEATHER_CELLS_PER_DEG = 10;

/**
 * Rounds a location to its weather cell. Shared so the client asks for exactly the cells the
 * server caches: spots in the same cell share one request and one cache entry.
 */
export function weatherCell(lat: number, lon: number): { lat: number; lon: number } {
  const snap = (value: number) => {
    const rounded = Math.round(value * WEATHER_CELLS_PER_DEG) / WEATHER_CELLS_PER_DEG;
    return rounded === 0 ? 0 : rounded; // avoid -0 in cache keys and URLs
  };
  return { lat: snap(lat), lon: snap(lon) };
}
