import { useMemo } from 'react';
import {
  groupByDay,
  nextGoWindow,
  scoreTimeline,
  type SpotTags,
  type TimelineHour,
  type TimeWindow,
  type WeatherResponse,
} from '@skate/shared';
import { dayLabel, daySummary, windowHeadline } from './bestTime';
import { LABEL_DISPLAY, toneFor } from './scoring';

const DAYS_SHOWN = 7;
const HOUR_MS = 60 * 60 * 1000;
const HOUR_TICKS = ['00', '06', '12', '18'];
const LEGEND = (['Go', 'Maybe', 'Wait', 'No'] as const).map((label) => ({
  label,
  ...LABEL_DISPLAY[label],
}));

interface BestTimeStripProps {
  weather: WeatherResponse;
  tags: SpotTags;
  now: number;
}

/**
 * Seven rows (one per local day) of 24 hour cells coloured by score. The cells are decoration:
 * each row's visible text summary carries the same information, for screen readers too.
 */
export function BestTimeStrip({ weather, tags, now }: BestTimeStripProps) {
  const offset = weather.utcOffsetSeconds;
  // About 170 scoreSpot calls: only redo them when the inputs change, not on every map move.
  const { goWindow, days, forecastEnd } = useMemo(() => {
    const timeline = scoreTimeline({ hours: weather.hours, now, tags });
    const lastScored = timeline.filter((hour) => hour.result !== null).at(-1);
    return {
      goWindow: nextGoWindow(timeline),
      days: groupByDay(timeline, offset).slice(0, DAYS_SHOWN),
      forecastEnd: lastScored ? lastScored.time + HOUR_MS : now,
    };
  }, [weather.hours, offset, now, tags]);

  return (
    <section className="best-time" aria-labelledby="best-time-heading">
      <h3 id="best-time-heading">Best time this week</h3>
      <p className="best-time__headline">{windowHeadline(goWindow, now, offset, forecastEnd)}</p>

      {/* Each label has its own pattern as well as its colour, shown here as a key. Hidden from
          screen readers, which get the same information from each day's text summary. */}
      <ul className="best-time__legend" aria-hidden="true">
        {LEGEND.map(({ label, symbol, tone }) => (
          <li key={label}>
            <span className={`best-time__cell best-time__swatch score-badge--${tone}`} />
            {symbol} {label}
          </li>
        ))}
        <li>
          <span className="best-time__cell best-time__swatch best-time__cell--empty" /> No data
        </li>
      </ul>

      <div className="best-time__ticks" aria-hidden="true">
        {HOUR_TICKS.map((tick) => (
          <span key={tick}>{tick}</span>
        ))}
      </div>
      <ol className="best-time__days">
        {days.map((day) => (
          <li key={day.start} className="best-time__day">
            <span className="best-time__label">{dayLabel(day.start, now, offset)}</span>
            <span className="visually-hidden">: </span>
            <span className="best-time__cells" aria-hidden="true">
              {day.hours.map((hour, i) => (
                <span key={i} className={cellClass(hour, goWindow)} />
              ))}
            </span>
            <span className="best-time__summary">{daySummary(day, offset)}</span>
          </li>
        ))}
      </ol>
      <p className="best-time__note">Times are local to the spot.</p>
    </section>
  );
}

function cellClass(hour: TimelineHour | null, goWindow: TimeWindow | null): string {
  const classes = ['best-time__cell'];
  // Past hours and hours without a score look the same: either way there's nothing to show.
  if (!hour?.result) classes.push('best-time__cell--empty');
  else classes.push(`score-badge--${toneFor(hour.result.label)}`);
  if (hour && goWindow && hour.time >= goWindow.start && hour.time < goWindow.end) {
    classes.push('best-time__cell--window');
  }
  return classes.join(' ');
}
