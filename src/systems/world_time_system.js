
import { SeededRNG } from "../core/math_utils.js";
import { TIME_CONFIG, COMMEMORATIVE_DATES } from "../core/world_defs.js";

export class WorldTimeSystem {
    constructor(seedStr, consoleLogger = null) {
        this.logger = consoleLogger;
        this.seedString = String(seedStr || "DOWNTOWN-2031").trim();

        const rng = new SeededRNG(`${this.seedString}::CALENDAR-START`);
        const minDay = TIME_CONFIG.SEED_START_DAY_MIN;
        const maxDay = TIME_CONFIG.SEED_START_DAY_MAX;
        const daySpan = maxDay - minDay + 1;
        this.startDay = minDay + Math.floor(rng.next() * daySpan);

        this.startYear = TIME_CONFIG.START_YEAR;
        this.startMonth = TIME_CONFIG.PRIDE_MONTH;
        this.startHour = TIME_CONFIG.DEFAULT_START_HOUR;
        this.startMinute = TIME_CONFIG.DEFAULT_START_MINUTE;
        this.startSecond = TIME_CONFIG.DEFAULT_START_SECOND;

        this.startTimestampMs = Date.UTC(
            this.startYear,
            this.startMonth - 1,
            this.startDay,
            this.startHour,
            this.startMinute,
            this.startSecond,
        );
        this.currentTimestampMs = this.startTimestampMs;
        this.elapsedGameSeconds = 0;

        this.activeEvents = new Map();
        this._snapshot = {};
        this.refreshSnapshot();
        this.evaluateCommemorativeDates(0, { console: this.logger });
    }

    static isLeapYear(year) {
        return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    }

    static getDaysInMonth(year, month) {
        return new Date(Date.UTC(year, month, 0)).getUTCDate();
    }

    refreshSnapshot() {
        const d = new Date(this.currentTimestampMs);
        const year = d.getUTCFullYear();
        const month = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        const dayOfWeek = d.getUTCDay();
        const hour = d.getUTCHours();
        const minute = d.getUTCMinutes();
        const second = d.getUTCSeconds();

        const pad2 = (n) => String(n).padStart(2, "0");
        const secondsInDay = hour * 3600 + minute * 60 + second;

        const snap = this._snapshot;
        snap.timestampMs = this.currentTimestampMs;
        snap.year = year;
        snap.month = month;
        snap.monthIndex = month - 1;
        snap.monthName = TIME_CONFIG.MONTH_NAMES[month - 1];
        snap.monthShort = TIME_CONFIG.MONTH_SHORT[month - 1];
        snap.day = day;
        snap.dayOfWeek = dayOfWeek;
        snap.dayOfWeekName = TIME_CONFIG.WEEKDAY_NAMES[dayOfWeek];
        snap.dayOfWeekShort = TIME_CONFIG.WEEKDAY_SHORT[dayOfWeek];
        snap.hour = hour;
        snap.minute = minute;
        snap.second = second;
        snap.secondsInDay = secondsInDay;
        snap.normalizedDayTime = secondsInDay / 86400;
        snap.isLeapYear = WorldTimeSystem.isLeapYear(year);

        snap.formattedDate = `${pad2(day)}/${pad2(month)}/${year}`;
        snap.formattedTime = `${pad2(hour)}:${pad2(minute)}`;
        snap.formattedTimeFull = `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
        snap.formattedFull = `${snap.dayOfWeekShort}, ${pad2(day)} ${snap.monthShort} ${year} • ${snap.formattedTime}`;

        return snap;
    }

    getSnapshot() {
        return this._snapshot;
    }

    update(realSimDt, context = null) {
        if (realSimDt <= 0) return;
        const dtGame = realSimDt * TIME_CONFIG.GAME_SECONDS_PER_REAL_SECOND;
        this.advanceGameSeconds(dtGame, context);
    }

    advanceGameSeconds(dtGameSeconds, context = null) {
        if (dtGameSeconds === 0) return;
        this.elapsedGameSeconds += dtGameSeconds;
        this.currentTimestampMs += dtGameSeconds * 1000;
        this.refreshSnapshot();
        this.evaluateCommemorativeDates(dtGameSeconds, context);
    }

    setDateTime(
        year,
        month,
        day,
        hour = 0,
        minute = 0,
        second = 0,
        context = null,
    ) {
        this.currentTimestampMs = Date.UTC(
            year,
            month - 1,
            day,
            hour,
            minute,
            second,
        );
        this.refreshSnapshot();
        this.evaluateCommemorativeDates(0, context);
    }

    evaluateCommemorativeDates(dtGameSeconds = 0, context = null) {
        const snap = this._snapshot;
        const ctx = context || { console: this.logger };

        for (const key of Object.keys(COMMEMORATIVE_DATES)) {
            const eventDef = COMMEMORATIVE_DATES[key];
            const shouldBeActive = Boolean(eventDef.isActive(snap));
            const wasActive = this.activeEvents.has(eventDef.id);

            if (shouldBeActive && !wasActive) {
                this.activeEvents.set(eventDef.id, eventDef);
                if (typeof eventDef.onStart === "function") {
                    eventDef.onStart(snap, ctx);
                }
            } else if (!shouldBeActive && wasActive) {
                this.activeEvents.delete(eventDef.id);
                if (typeof eventDef.onEnd === "function") {
                    eventDef.onEnd(snap, ctx);
                }
            }

            if (shouldBeActive && typeof eventDef.onUpdate === "function") {
                eventDef.onUpdate(snap, dtGameSeconds, ctx);
            }
        }
    }

    getActiveEvents() {
        const snap = this._snapshot;
        const list = [];
        for (const eventDef of this.activeEvents.values()) {
            const sub =
                typeof eventDef.getSubEvent === "function"
                    ? eventDef.getSubEvent(snap)
                    : null;
            const mods =
                typeof eventDef.getModifiers === "function"
                    ? eventDef.getModifiers(snap)
                    : {};
            list.push({
                id: eventDef.id,
                name: eventDef.name,
                shortName: eventDef.shortName,
                progress:
                    typeof eventDef.getProgress === "function"
                        ? eventDef.getProgress(snap)
                        : 0,
                subEvent: sub,
                modifiers: mods,
            });
        }
        return list;
    }

    isEventActive(eventId) {
        return this.activeEvents.has(eventId);
    }
}
