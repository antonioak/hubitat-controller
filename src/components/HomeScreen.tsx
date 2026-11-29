import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../state/store";
import { Icon } from "../lib/icons";
import { devicesByRoom } from "../model/house";
import { isActive } from "../lib/visual";
import type { Device } from "../model/types";
import {
  fetchWeather,
  fetchAirQuality,
  describeWeather,
  aqiCategory,
  type WeatherForecast,
  type AirQualityForecast,
} from "../api/weather";
import type { CalendarData, CalendarEvent, PhotosData, TasksData, TaskItem } from "../api/backend";
import {
  findVacationSwitch,
  fmtVacationTime,
  hubToDate,
  inputToDate,
  inputToHub,
  THERMOSTAT_LEAD_HOURS,
  upcomingInput,
  VACATION_RETURN_VAR,
  VACATION_START_VAR,
  VACATION_SWITCH_LABEL,
} from "../lib/vacation";

const WEATHER_REFRESH_MS = 15 * 60 * 1000;
const AQ_REFRESH_MS = 30 * 60 * 1000;
const CALENDAR_REFRESH_MS = 10 * 60 * 1000;
const TASKS_REFRESH_MS = 10 * 60 * 1000;
const PHOTOS_REFRESH_MS = 30 * 60 * 1000;
/** How far ahead the agenda fetches, so the detail view can page through days. */
const AGENDA_DAYS = 14;
/** Cap the slideshow so a huge Drive folder doesn't mount hundreds of <img> tags. */
const PHOTO_LIMIT = 80;

type PollState<T> = { data?: T; error?: string; loading: boolean };

/** Fetch on mount + on a fixed interval, exposing loading/error/data. */
function usePoll<T>(fn: () => Promise<T>, intervalMs: number, enabled: boolean, key: string): PollState<T> {
  const [state, setState] = useState<PollState<T>>({ loading: enabled });
  useEffect(() => {
    if (!enabled) {
      setState({ loading: false });
      return;
    }
    let alive = true;
    const run = () =>
      fn()
        .then((d) => alive && setState({ data: d, loading: false }))
        .catch((e) => alive && setState({ error: e?.message ?? "Failed to load", loading: false }));
    run();
    const id = setInterval(run, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // `key` captures the inputs that should retrigger a fetch (location, day, backend state).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, intervalMs, key]);
  return state;
}

type ModalKind = null | "agenda" | "weather" | "air";

export function HomeScreen() {
  const weatherConfig = useStore((s) => s.weatherConfig);
  const fetchCalendar = useStore((s) => s.fetchCalendar);
  const fetchTasks = useStore((s) => s.fetchTasks);
  const fetchPhotos = useStore((s) => s.fetchPhotos);
  const backendStatus = useStore((s) => s.backendStatus);
  const [modal, setModal] = useState<ModalKind>(null);

  const today = localDayKey();
  const locKey = weatherConfig ? `${weatherConfig.latitude},${weatherConfig.longitude},${weatherConfig.units}` : "";

  const weather = usePoll<WeatherForecast>(() => fetchWeather(weatherConfig!), WEATHER_REFRESH_MS, !!weatherConfig, locKey);
  const air = usePoll<AirQualityForecast>(() => fetchAirQuality(weatherConfig!), AQ_REFRESH_MS, !!weatherConfig, locKey);
  // Fetch a two-week window once; the card shows today and the detail modal pages within it.
  const calendar = usePoll<CalendarData>(
    () => fetchCalendar({ start: today, days: AGENDA_DAYS }),
    CALENDAR_REFRESH_MS,
    true,
    `${backendStatus}:${today}`,
  );
  const tasks = usePoll<TasksData>(() => fetchTasks(), TASKS_REFRESH_MS, true, `${backendStatus}:${today}`);
  const photos = usePoll<PhotosData>(() => fetchPhotos(), PHOTOS_REFRESH_MS, true, String(backendStatus));

  return (
    <div className="home">
      <div className="home-row home-row-hero">
        <PhotoCard state={photos} />
        <DayGlanceCard calendar={calendar} tasks={tasks} onOpen={() => setModal("agenda")} />
      </div>

      <div className="home-row home-row-wx">
        <WeatherCard state={weather} config={weatherConfig} onOpen={() => setModal("weather")} />
        <AirQualityCard state={air} enabled={!!weatherConfig} onOpen={() => setModal("air")} />
      </div>

      <div className="home-row">
        <ActiveRoomsCard />
        <VacationCard />
      </div>

      {modal === "agenda" && (
        <AgendaModal calendar={calendar} tasks={tasks} today={today} onClose={() => setModal(null)} />
      )}
      {modal === "weather" && <WeatherModal state={weather} config={weatherConfig} onClose={() => setModal(null)} />}
      {modal === "air" && <AirModal state={air} onClose={() => setModal(null)} />}
    </div>
  );
}

// ---------- Date helpers ----------

/** Local "YYYY-MM-DD" (avoids the UTC drift of toISOString near midnight). */
function localDayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
const dayKeyOf = (iso: string) => iso.slice(0, 10);
const addDays = (key: string, n: number) => localDayKey(new Date(new Date(`${key}T00:00`).getTime() + n * 86400000));

function fmtHour(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function fmtDayLabel(key: string, today: string): string {
  if (key === today) return "Today";
  if (key === addDays(today, 1)) return "Tomorrow";
  return new Date(`${key}T00:00`).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
}
const round = (n: number) => (Number.isNaN(n) ? "—" : String(Math.round(n)));

/** Whole days since the Unix epoch in local time — increments at local midnight. */
function localDayNumber(d = new Date()): number {
  return Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000);
}

// ---------- Photo slideshow ----------

/**
 * Deterministic Fisher–Yates: same seed → same order. Keeps the photo order varied but stable
 * across reloads, so a kiosk that refreshes doesn't reshuffle and jump to a different picture.
 */
function seededShuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function PhotoCard({ state }: { state: PollState<PhotosData> }) {
  const { data, loading } = state;
  // One photo per calendar day: fixed shuffled order, indexed by the day number, so it switches
  // once at local midnight and stays put all day (the 30-min photo poll re-renders it into the
  // new day). No timers — robust across reloads/sleep on a wall tablet.
  const photos = useMemo(() => seededShuffle(data?.photos ?? [], 0x5f375a86).slice(0, PHOTO_LIMIT), [data]);

  // Manual skip: an offset layered on top of the day index, so a tap steps forward through the
  // shuffled order while the automatic per-day advance still works underneath it.
  const [offset, setOffset] = useState(0);

  const configured = data?.configured;
  const current = photos.length ? photos[(localDayNumber() + offset) % photos.length] : undefined;

  return (
    <section className="home-card photo-card">
      {current ? (
        <>
          <img key={current.id} className="photo-img" src={current.url} alt="" />
          <div className="photo-badge">
            <Icon name="photo" size={15} />
          </div>
          {photos.length > 1 && (
            <div className="photo-nav">
              <button
                className="photo-nav-btn"
                onClick={() => setOffset((o) => o - 1)}
                aria-label="Previous photo"
              >
                <Icon name="chevron-left" size={22} />
              </button>
              <button
                className="photo-nav-btn"
                onClick={() => setOffset((o) => o + 1)}
                aria-label="Next photo"
              >
                <Icon name="chevron-right" size={22} />
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="photo-empty">
          <Icon name="photo" size={30} color="var(--text-faint)" />
          <span>
            {loading
              ? "Loading photos…"
              : configured === false
                ? "Add a photo folder to the mini-PC backend to show family photos here."
                : "No photos in the folder yet."}
          </span>
        </div>
      )}
    </section>
  );
}

// ---------- Day at a Glance ----------

interface PersonGroup {
  name: string;
  color?: string;
  events: CalendarEvent[];
}

/** Group a single day's events by calendar (≈ person), each person's events time-sorted. */
function groupByPerson(events: CalendarEvent[], dayKey: string): PersonGroup[] {
  const map = new Map<string, PersonGroup>();
  for (const e of events) {
    if (dayKeyOf(e.start) !== dayKey) continue;
    const name = e.calendar ?? "Calendar";
    if (!map.has(name)) map.set(name, { name, color: e.color, events: [] });
    map.get(name)!.events.push(e);
  }
  for (const g of map.values()) {
    g.events.sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function DayGlanceCard({
  calendar,
  tasks,
  onOpen,
}: {
  calendar: PollState<CalendarData>;
  tasks: PollState<TasksData>;
  onOpen: () => void;
}) {
  const today = localDayKey();
  const events = calendar.data?.events ?? [];
  const people = groupByPerson(events, today);
  const dueToday = (tasks.data?.tasks ?? []).filter((t) => t.due === today);

  const notConnected = calendar.data && !calendar.data.configured;
  const empty = people.length === 0 && dueToday.length === 0;

  return (
    <section className="home-card glance-card clickable" onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}>
      <CardHead
        icon="calendar-event"
        title="Day at a Glance"
        trailing={<span className="glance-open">Week <Icon name="chevron-right" size={14} /></span>}
      />
      <div className="glance-date">{new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</div>

      {calendar.loading ? (
        <div className="home-empty">Loading agenda…</div>
      ) : notConnected ? (
        <div className="home-empty">
          {calendar.data?.authUrl
            ? "Calendar needs authorization — open the backend’s Google setup link to connect the household account."
            : "Household calendar isn’t connected yet."}
        </div>
      ) : empty ? (
        <div className="home-empty">Nothing scheduled today. Enjoy the calm.</div>
      ) : (
        <div className="glance-scroll">
          {people.map((p) => (
            <div className="glance-person" key={p.name}>
              <div className="glance-person-name">
                <span className="cal-dot" style={{ background: p.color ?? "var(--accent)" }} />
                {p.name}
              </div>
              {p.events.map((e) => (
                <div className="glance-ev" key={e.id}>
                  <span className="glance-time">{e.allDay ? "All day" : fmtHour(e.start)}</span>
                  <span className="glance-title">{e.title}</span>
                </div>
              ))}
            </div>
          ))}
          {dueToday.length > 0 && (
            <div className="glance-person">
              <div className="glance-person-name">
                <Icon name="checklist" size={14} color="var(--accent)" /> Due today
              </div>
              {dueToday.map((t) => (
                <div className="glance-ev" key={t.id}>
                  <span className="task-check" />
                  <span className="glance-title">{t.title}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------- Agenda detail modal (day switcher) ----------

function AgendaModal({
  calendar,
  tasks,
  today,
  onClose,
}: {
  calendar: PollState<CalendarData>;
  tasks: PollState<TasksData>;
  today: string;
  onClose: () => void;
}) {
  const [day, setDay] = useState(today);
  const lastDay = addDays(today, AGENDA_DAYS - 1);

  const events = calendar.data?.events ?? [];
  const allTasks = tasks.data?.tasks ?? [];
  const people = groupByPerson(events, day);
  const dueThisDay = allTasks.filter((t) => t.due === day);
  const undated = day === today ? allTasks.filter((t) => !t.due) : [];
  const empty = people.length === 0 && dueThisDay.length === 0 && undated.length === 0;

  return (
    <Modal title="Day at a Glance" icon="calendar-event" onClose={onClose}>
      <div className="agenda-nav">
        <button className="icon-btn" disabled={day <= today} onClick={() => setDay((d) => addDays(d, -1))} aria-label="Previous day">
          <Icon name="chevron-left" size={18} />
        </button>
        <span className="agenda-day-label">{fmtDayLabel(day, today)}</span>
        <button className="icon-btn" disabled={day >= lastDay} onClick={() => setDay((d) => addDays(d, 1))} aria-label="Next day">
          <Icon name="chevron-right" size={18} />
        </button>
      </div>

      {empty ? (
        <div className="home-empty">Nothing scheduled.</div>
      ) : (
        <div className="agenda-body">
          {people.map((p) => (
            <div className="agenda-person" key={p.name}>
              <div className="glance-person-name">
                <span className="cal-dot" style={{ background: p.color ?? "var(--accent)" }} />
                {p.name}
              </div>
              {p.events.map((e) => (
                <div className="agenda-ev" key={e.id}>
                  <span className="glance-time">{e.allDay ? "All day" : fmtHour(e.start)}</span>
                  <div className="agenda-ev-body">
                    <div className="glance-title">{e.title}</div>
                    {e.location && <div className="cal-loc">{e.location}</div>}
                  </div>
                </div>
              ))}
            </div>
          ))}

          {dueThisDay.length > 0 && (
            <TaskSection title="Due" items={dueThisDay} />
          )}
          {undated.length > 0 && <TaskSection title="To-do (no date)" items={undated} />}
        </div>
      )}
    </Modal>
  );
}

function TaskSection({ title, items }: { title: string; items: TaskItem[] }) {
  return (
    <div className="agenda-person">
      <div className="glance-person-name">
        <Icon name="checklist" size={14} color="var(--accent)" /> {title}
      </div>
      {items.map((t) => (
        <div className="agenda-ev" key={t.id}>
          <span className="task-check" />
          <div className="agenda-ev-body">
            <div className="glance-title">{t.title}</div>
            {t.notes && <div className="cal-loc">{t.notes}</div>}
            <div className="task-list-name">{t.list}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- Weather (compact card + detail modal) ----------

function WeatherCard({
  state,
  config,
  onOpen,
}: {
  state: PollState<WeatherForecast>;
  config?: { locationName?: string; latitude: number; longitude: number };
  onOpen: () => void;
}) {
  if (!config) {
    return (
      <section className="home-card">
        <CardHead icon="cloud" title="Weather" />
        <div className="home-empty">
          Add a <code>weather</code> block with your <code>latitude</code> and <code>longitude</code> to{" "}
          <code>shc-config.json</code> to see the forecast.
        </div>
      </section>
    );
  }
  const locName = config.locationName ?? `${config.latitude.toFixed(2)}, ${config.longitude.toFixed(2)}`;
  const { data, error, loading } = state;
  const today = data?.daily?.[0];
  const desc = data ? describeWeather(data.current.weatherCode, data.current.isDay) : null;

  return (
    <section className="home-card clickable" onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}>
      <CardHead
        icon="cloud"
        title="Weather"
        trailing={<span className="home-loc"><Icon name="map-pin" size={13} /> {locName}</span>}
      />
      {loading && <div className="home-empty">Loading forecast…</div>}
      {error && <div className="home-empty">Couldn’t load the forecast.</div>}
      {data && desc && (
        <div className="wx-now">
          <Icon name={desc.icon} size={50} color="var(--accent)" />
          <div className="wx-now-temp">{round(data.current.temperature)}°</div>
          <div className="wx-now-meta">
            <div className="wx-cond">{desc.label}</div>
            {today && (
              <div className="wx-sub">
                H {round(today.tempMax)}° · L {round(today.tempMin)}°
              </div>
            )}
            <div className="wx-sub wx-more">Full forecast <Icon name="chevron-right" size={13} /></div>
          </div>
        </div>
      )}
    </section>
  );
}

function WeatherModal({
  state,
  config,
  onClose,
}: {
  state: PollState<WeatherForecast>;
  config?: { locationName?: string; latitude: number; longitude: number };
  onClose: () => void;
}) {
  const { data } = state;
  const locName = config?.locationName ?? "Weather";
  return (
    <Modal title={locName} icon="cloud" onClose={onClose}>
      {!data ? (
        <div className="home-empty">Couldn’t load the forecast.</div>
      ) : (
        <>
          <div className="wx-now">
            <Icon name={describeWeather(data.current.weatherCode, data.current.isDay).icon} size={54} color="var(--accent)" />
            <div className="wx-now-temp">{round(data.current.temperature)}°</div>
            <div className="wx-now-meta">
              <div className="wx-cond">{describeWeather(data.current.weatherCode, data.current.isDay).label}</div>
              <div className="wx-sub">
                Feels {round(data.current.apparentTemperature)}° · <Icon name="droplet" size={12} /> {round(data.current.humidity)}% ·{" "}
                <Icon name="wind" size={12} /> {round(data.current.windSpeed)} {data.units.wind}
              </div>
            </div>
          </div>

          <div className="wx-hourly">
            {data.hourly.slice(0, 12).map((h) => (
              <div className="wx-hour" key={h.time}>
                <span className="wx-hour-t">{new Date(h.time).toLocaleTimeString([], { hour: "numeric" })}</span>
                <Icon name={describeWeather(h.weatherCode, true).icon} size={22} />
                <span className="wx-hour-temp">{round(h.temperature)}°</span>
                {h.precipProbability >= 20 && (
                  <span className="wx-precip"><Icon name="droplet" size={11} /> {round(h.precipProbability)}%</span>
                )}
              </div>
            ))}
          </div>

          <div className="wx-daily">
            {data.daily.map((d, i) => (
              <div className="wx-day" key={d.date}>
                <span className="wx-day-name">{i === 0 ? "Today" : new Date(`${d.date}T00:00`).toLocaleDateString([], { weekday: "short" })}</span>
                <Icon name={describeWeather(d.weatherCode, true).icon} size={20} />
                {d.precipProbability >= 20 ? (
                  <span className="wx-precip"><Icon name="droplet" size={11} /> {round(d.precipProbability)}%</span>
                ) : (
                  <span className="wx-precip wx-precip-none" />
                )}
                <span className="wx-day-temps">
                  <b>{round(d.tempMax)}°</b> <span className="wx-lo">{round(d.tempMin)}°</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

// ---------- Air quality (compact card + detail modal) ----------

function AirQualityCard({
  state,
  enabled,
  onOpen,
}: {
  state: PollState<AirQualityForecast>;
  enabled: boolean;
  onOpen: () => void;
}) {
  if (!enabled) {
    return (
      <section className="home-card">
        <CardHead icon="gauge" title="Air quality" />
        <div className="home-empty">Set your location to see air quality.</div>
      </section>
    );
  }
  const { data, error, loading } = state;
  const cat = data ? aqiCategory(data.aqi, data.standard) : null;

  return (
    <section className="home-card clickable" onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}>
      <CardHead icon="gauge" title="Air quality"
        trailing={<span className="wx-sub wx-more">Details <Icon name="chevron-right" size={13} /></span>} />
      {loading && <div className="home-empty">Loading…</div>}
      {error && <div className="home-empty">Couldn’t load air quality.</div>}
      {data && cat && (
        <>
          <div className="aq-now">
            <div className="aq-value" style={{ color: cat.color }}>{round(data.aqi)}</div>
            <div className="aq-meta">
              <div className="aq-cat" style={{ color: cat.color }}>{cat.label}</div>
              <div className="wx-sub">{data.standard === "european" ? "European AQI" : "US AQI"}</div>
            </div>
          </div>
          <div className="aq-bar">
            <div className="aq-bar-fill" style={{ width: `${Math.round(cat.fraction * 100)}%`, background: cat.color }} />
          </div>
        </>
      )}
    </section>
  );
}

function AirModal({ state, onClose }: { state: PollState<AirQualityForecast>; onClose: () => void }) {
  const { data } = state;
  const cat = data ? aqiCategory(data.aqi, data.standard) : null;
  return (
    <Modal title="Air quality" icon="gauge" onClose={onClose}>
      {!data || !cat ? (
        <div className="home-empty">Couldn’t load air quality.</div>
      ) : (
        <>
          <div className="aq-now">
            <div className="aq-value" style={{ color: cat.color }}>{round(data.aqi)}</div>
            <div className="aq-meta">
              <div className="aq-cat" style={{ color: cat.color }}>{cat.label}</div>
              <div className="wx-sub">{data.standard === "european" ? "European AQI" : "US AQI"}</div>
            </div>
          </div>
          <div className="aq-pollutants">
            <Pollutant label="PM2.5" value={data.pm25} unit="µg" />
            <Pollutant label="PM10" value={data.pm10} unit="µg" />
            <Pollutant label="O₃" value={data.ozone} unit="µg" />
            <Pollutant label="NO₂" value={data.no2} unit="µg" />
          </div>
          {data.daily.length > 1 && (
            <div className="aq-daily">
              {data.daily.map((d, i) => {
                const c = aqiCategory(d.aqiMax, data.standard);
                return (
                  <div className="aq-day" key={d.date}>
                    <span className="wx-day-name">{i === 0 ? "Today" : new Date(`${d.date}T00:00`).toLocaleDateString([], { weekday: "short" })}</span>
                    <span className="aq-dot" style={{ background: c.color }} />
                    <span className="aq-day-val">{round(d.aqiMax)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function Pollutant({ label, value, unit }: { label: string; value: number; unit: string }) {
  return (
    <div className="aq-poll">
      <span className="aq-poll-label">{label}</span>
      <span className="aq-poll-val">
        {round(value)}
        <small> {unit}</small>
      </span>
    </div>
  );
}

// ---------- Active rooms ("What's On") ----------

function ActiveRoomsCard() {
  const house = useStore((s) => s.house);
  const devices = useStore((s) => s.devices);
  const setRoom = useStore((s) => s.setRoom);

  const byRoom = devicesByRoom(house, Object.values(devices));
  const activeRooms = house.rooms
    .map((room) => ({ room, on: (byRoom.get(room.id) ?? []).filter((d) => isActive(d)) }))
    .filter((r) => r.on.length > 0);

  return (
    <section className="home-card">
      <CardHead icon="bulb" title="What's on"
        trailing={<span className="home-count">{activeRooms.reduce((n, r) => n + r.on.length, 0)}</span>} />
      {activeRooms.length === 0 ? (
        <div className="home-empty">All quiet — nothing is on right now.</div>
      ) : (
        <div className="active-rooms">
          {activeRooms.map(({ room, on }) => (
            <button key={room.id} className="active-room" onClick={() => setRoom(room.id)}>
              <Icon name={room.icon} size={18} color="var(--accent)" />
              <div className="active-room-body">
                <div className="active-room-name">{room.name}</div>
                <div className="active-room-devs">{summarizeOn(on)}</div>
              </div>
              <span className="badge">{on.length}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function summarizeOn(devices: Device[]): string {
  const names = devices.map((d) => d.label);
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2} more`;
}

// ---------- Vacation mode ----------

const VACATION_REFRESH_MS = 5 * 60 * 1000;

type Notice = { kind: "ok" | "error"; text: string } | null;

function VacationCard() {
  const devices = useStore((s) => s.devices);
  const sendCommand = useStore((s) => s.sendCommand);
  const getHubVariable = useStore((s) => s.getHubVariable);
  const setHubVariable = useStore((s) => s.setHubVariable);
  const ready = useStore((s) => s.ready);

  const sw = findVacationSwitch(devices);
  const on = sw?.attributes.switch === "on";

  // Last values read from (or written to) the hub, and the editable drafts.
  const [hubStart, setHubStart] = useState<string | null>(null);
  const [hubReturn, setHubReturn] = useState<string | null>(null);
  const [startIn, setStartIn] = useState("");
  const [returnIn, setReturnIn] = useState("");
  const [loadError, setLoadError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const dirty = startIn !== upcomingInput(hubStart) || returnIn !== upcomingInput(hubReturn);
  // True once the user types; a background refresh never clobbers an edit in progress.
  const editedRef = useRef(false);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = async () => {
      try {
        const [s, r] = await Promise.all([getHubVariable(VACATION_START_VAR), getHubVariable(VACATION_RETURN_VAR)]);
        if (!alive) return;
        setHubStart(String(s.value ?? ""));
        setHubReturn(String(r.value ?? ""));
        setLoadError(undefined);
        if (!editedRef.current) {
          setStartIn(upcomingInput(String(s.value ?? "")));
          setReturnIn(upcomingInput(String(r.value ?? "")));
        }
      } catch (e) {
        if (alive) setLoadError(e instanceof Error ? e.message : "Couldn't read the schedule");
      }
    };
    load();
    const id = setInterval(load, VACATION_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [ready, getHubVariable]);

  const now = new Date();
  const startAt = hubToDate(hubStart);
  const returnAt = hubToDate(hubReturn);
  let status: string;
  if (on) {
    status = returnAt && returnAt > now ? `On · ends ${fmtVacationTime(returnAt)}` : "On · no return time scheduled";
  } else if (startAt && startAt > now) {
    status = `Starts ${fmtVacationTime(startAt)}`;
    if (returnAt && returnAt > startAt) status += ` · ends ${fmtVacationTime(returnAt)}`;
  } else {
    status = "Off · nothing scheduled";
  }

  const save = async () => {
    setNotice(null);
    const err = (text: string) => setNotice({ kind: "error", text });
    const start = startIn ? inputToDate(startIn) : null;
    const ret = inputToDate(returnIn);
    const hadStart = upcomingInput(hubStart) !== "";
    // Hub variables can't be emptied, so a scheduled start can be moved but not removed.
    if (!startIn && hadStart) return err("A scheduled start can't be cleared — pick a new time instead.");
    if (!startIn && !on) return err("Pick when it should start, or use the switch to start now.");
    if (startIn && !start) return err("Start date/time is incomplete.");
    if (!ret) return err("Pick a return date/time.");
    const t = Date.now();
    const startChanged = startIn !== upcomingInput(hubStart);
    const returnChanged = returnIn !== upcomingInput(hubReturn);
    // A past start would never fire — the switch is the way to start right now.
    if (start && startChanged && start.getTime() <= t) return err("Start is in the past — use the switch to turn it on now.");
    if (ret.getTime() <= t) return err("Return must be in the future.");
    if (start && ret <= start) return err("Return must be after the start.");

    setSaving(true);
    try {
      if (startChanged) setHubStart(String((await setHubVariable(VACATION_START_VAR, inputToHub(startIn))).value));
      if (returnChanged) setHubReturn(String((await setHubVariable(VACATION_RETURN_VAR, inputToHub(returnIn))).value));
      editedRef.current = false;
      setNotice({ kind: "ok", text: "Schedule saved to the hub." });
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : "Couldn't save the schedule" });
    } finally {
      setSaving(false);
    }
  };

  const revert = () => {
    editedRef.current = false;
    setStartIn(upcomingInput(hubStart));
    setReturnIn(upcomingInput(hubReturn));
    setNotice(null);
  };

  return (
    <section className={`home-card vacation-card${on ? " on" : ""}`}>
      <CardHead
        icon="plane"
        title="Vacation mode"
        trailing={
          sw ? (
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={on ? "Turn vacation mode off" : "Turn vacation mode on"}
              className={`vac-toggle${on ? " on" : ""}`}
              onClick={() => sendCommand(sw.id, on ? "off" : "on")}
            >
              <span className="vac-toggle-knob" />
            </button>
          ) : undefined
        }
      />

      {!sw ? (
        <div className="home-empty">
          No <code>{VACATION_SWITCH_LABEL}</code> switch found. Add it to the Maker API's devices.
        </div>
      ) : (
        <>
          <div className={`vac-status${on ? " on" : ""}`}>{status}</div>

          {loadError ? (
            <div className="home-empty">
              Couldn't read the schedule ({loadError}). In the Maker API app, allow the{" "}
              <code>{VACATION_START_VAR}</code> and <code>{VACATION_RETURN_VAR}</code> hub variables.
            </div>
          ) : (
            <>
              <div className="vac-fields">
                <label className="vac-field">
                  <span>Leaving</span>
                  <input
                    type="datetime-local"
                    value={startIn}
                    onChange={(e) => { editedRef.current = true; setStartIn(e.target.value); setNotice(null); }}
                  />
                </label>
                <label className="vac-field">
                  <span>Returning</span>
                  <input
                    type="datetime-local"
                    value={returnIn}
                    onChange={(e) => { editedRef.current = true; setReturnIn(e.target.value); setNotice(null); }}
                  />
                </label>
              </div>
              <div className="vac-actions">
                <button type="button" className="vac-btn primary" disabled={!dirty || saving} onClick={save}>
                  {saving ? "Saving…" : "Save schedule"}
                </button>
                {dirty && !saving && (
                  <button type="button" className="vac-btn" onClick={revert}>Cancel</button>
                )}
                {notice && <span className={`vac-notice ${notice.kind}`}>{notice.text}</span>}
              </div>
              <div className="vac-hint">
                Lights follow an evening routine while it's on. Thermostat goes Away and resumes{" "}
                {THERMOSTAT_LEAD_HOURS} hours before you return.
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

// ---------- Shared ----------

function Modal({
  title,
  icon,
  onClose,
  children,
}: {
  title: string;
  icon: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" ref={ref} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal>
        <div className="modal-head">
          <Icon name={icon} size={18} color="var(--accent)" />
          <span className="modal-title">{title}</span>
          <button className="icon-btn modal-close" onClick={onClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function CardHead({ icon, title, trailing }: { icon: string; title: string; trailing?: React.ReactNode }) {
  return (
    <div className="home-card-head">
      <Icon name={icon} size={18} color="var(--accent)" />
      <span className="home-card-title">{title}</span>
      {trailing && <span className="home-card-trailing">{trailing}</span>}
    </div>
  );
}
