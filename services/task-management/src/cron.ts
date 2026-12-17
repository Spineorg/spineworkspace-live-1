/**
 * Task Management — Cron expression parser.
 *
 * Parses 5-field standard cron expressions.
 * Supports: star, step, ranges, and comma lists.
 * Does NOT support L, W, or hash-style tokens.
 */

export interface CronParts {
  minute: number[];
  hour: number[];
  dayOfMonth: number[];
  month: number[];
  dayOfWeek: number[];
}

export function parseCron(expr: string): CronParts {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Invalid cron expression (expected 5 fields): ${expr}`);
  }

  const parseField = (field: string, max: number): number[] => {
    const values = new Set<number>();
    for (const part of field.split(",")) {
      if (part.includes("/")) {
        const [range, stepStr] = part.split("/");
        const step = parseInt(stepStr, 10);
        if (isNaN(step) || step < 1) throw new Error(`Invalid step in cron field: ${part}`);
        let start: number;
        if (range === "*") {
          start = 0;
        } else if (range.includes("-")) {
          const [lo] = range.split("-").map(Number);
          start = lo;
        } else {
          start = parseInt(range, 10);
          if (isNaN(start)) throw new Error(`Invalid range start in cron field: ${part}`);
        }
        for (let i = start; i <= max; i += step) values.add(i);
      } else if (part.includes("-")) {
        const [loStr, hiStr] = part.split("-").map(Number);
        if (isNaN(loStr) || isNaN(hiStr)) throw new Error(`Invalid range in cron field: ${part}`);
        for (let i = loStr; i <= hiStr; i++) values.add(i);
      } else if (part === "*") {
        for (let i = 0; i <= max; i++) values.add(i);
      } else {
        const n = parseInt(part, 10);
        if (isNaN(n)) throw new Error(`Invalid number in cron field: ${part}`);
        values.add(n);
      }
    }
    return [...values].filter((v) => v >= 0 && v <= max);
  };

  return {
    minute: parseField(fields[0], 59),
    hour: parseField(fields[1], 23),
    dayOfMonth: parseField(fields[2], 31),
    month: parseField(fields[3], 12),
    dayOfWeek: parseField(fields[4], 6),
  };
}

export function nextCronRun(expr: string, from: Date = new Date()): Date {
  const parts = parseCron(expr);
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  // Start checking from the next minute to avoid immediate re-fire
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  for (let i = 0; i < 366 * 24 * 60; i++) {
    const m = cursor.getUTCMinutes();
    const h = cursor.getUTCHours();
    const dom = cursor.getUTCDate();
    const mo = cursor.getUTCMonth() + 1;
    const dow = cursor.getUTCDay();

    if (
      parts.minute.includes(m) &&
      parts.hour.includes(h) &&
      parts.dayOfMonth.includes(dom) &&
      parts.month.includes(mo) &&
      parts.dayOfWeek.includes(dow)
    ) {
      return cursor;
    }

    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }

  throw new Error(`Could not compute next run for cron expression: ${expr}`);
}
