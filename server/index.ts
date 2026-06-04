import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { createServer, type ServerResponse } from "node:http";
import { resolve } from "node:path";

type Kind = "event" | "person";

type RawRecord = {
  title: string;
  unique_id: string;
  kind: Kind;
  category: string;
  country?: string;
  start_date: string;
  end_date?: string;
};

type TimelineRecord = RawRecord & {
  idNumber: number;
  startYear: number;
  endYear: number;
};

type TimelineResponse = {
  range: { start: number; end: number; limit: number };
  loadedAt: string;
  bucketSizeYears: number;
  totals: Record<Kind, number>;
  events: TimelineRecord[];
  people: TimelineRecord[];
};

const PORT = Number(process.env.PORT ?? 8787);
const DATA_PATH = resolve(process.env.DATA_PATH ?? "out.jsonl");
const BUCKET_SIZE_YEARS = 100;
const MAX_LIMIT = 250;

const byKind: Record<Kind, TimelineRecord[]> = {
  event: [],
  person: [],
};

const bucketIndex: Record<Kind, Map<number, number[]>> = {
  event: new Map(),
  person: new Map(),
};

function parseYear(value: string | undefined): number | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  const match = trimmed.match(/(\d{1,4})(?:-\d{1,2})?(?:-\d{1,2})?\s*(BC|BCE)?/i);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  if (!Number.isFinite(year)) {
    return null;
  }

  return match[2] ? -year : year;
}

function bucketForYear(year: number): number {
  return Math.floor(year / BUCKET_SIZE_YEARS);
}

function addToBuckets(record: TimelineRecord, index: number): void {
  const startBucket = bucketForYear(record.startYear);
  const endBucket = bucketForYear(record.endYear);

  for (let bucket = startBucket; bucket <= endBucket; bucket += 1) {
    const records = bucketIndex[record.kind].get(bucket);
    if (records) {
      records.push(index);
    } else {
      bucketIndex[record.kind].set(bucket, [index]);
    }
  }
}

async function loadData(): Promise<void> {
  const lines = createInterface({
    input: createReadStream(DATA_PATH, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });

  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }

    let raw: RawRecord;
    try {
      raw = JSON.parse(line) as RawRecord;
    } catch {
      continue;
    }

    if (raw.kind !== "event" && raw.kind !== "person") {
      continue;
    }

    const startYear = parseYear(raw.start_date);
    if (startYear === null) {
      continue;
    }

    const parsedEndYear = parseYear(raw.end_date);
    const endYear = parsedEndYear ?? startYear;
    const record: TimelineRecord = {
      ...raw,
      idNumber: Number(raw.unique_id) || Number.MAX_SAFE_INTEGER,
      startYear: Math.min(startYear, endYear),
      endYear: Math.max(startYear, endYear),
    };

    const index = byKind[record.kind].push(record) - 1;
    addToBuckets(record, index);
  }
}

function queryKind(kind: Kind, start: number, end: number, limit: number): TimelineRecord[] {
  const startBucket = bucketForYear(start);
  const endBucket = bucketForYear(end);
  const seen = new Set<number>();
  const candidates: TimelineRecord[] = [];

  for (let bucket = startBucket; bucket <= endBucket; bucket += 1) {
    const indexes = bucketIndex[kind].get(bucket);
    if (!indexes) {
      continue;
    }

    for (const index of indexes) {
      if (seen.has(index)) {
        continue;
      }
      seen.add(index);

      const record = byKind[kind][index];
      if (record.startYear <= end && record.endYear >= start) {
        candidates.push(record);
      }
    }
  }

  return candidates.sort((a, b) => a.idNumber - b.idNumber).slice(0, limit);
}

function readNumberParam(url: URL, name: string, fallback: number): number {
  const value = Number(url.searchParams.get(name));
  return Number.isFinite(value) ? value : fallback;
}

function buildTimelineResponse(url: URL): TimelineResponse {
  const requestedStart = Math.trunc(readNumberParam(url, "start", 1800));
  const requestedEnd = Math.trunc(readNumberParam(url, "end", 2026));
  const start = Math.min(requestedStart, requestedEnd);
  const end = Math.max(requestedStart, requestedEnd);
  const limit = Math.min(Math.max(Math.trunc(readNumberParam(url, "limit", 48)), 1), MAX_LIMIT);

  return {
    range: { start, end, limit },
    loadedAt: new Date().toISOString(),
    bucketSizeYears: BUCKET_SIZE_YEARS,
    totals: {
      event: byKind.event.length,
      person: byKind.person.length,
    },
    events: queryKind("event", start, end, limit),
    people: queryKind("person", start, end, limit),
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(body));
}

await loadData();

createServer((req, res) => {
  if (!req.url) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host ?? "127.0.0.1"}`);
  if (url.pathname === "/api/health") {
    sendJson(res, 200, {
      status: "ok",
      dataPath: DATA_PATH,
      totals: { event: byKind.event.length, person: byKind.person.length },
    });
    return;
  }

  if (url.pathname === "/api/timeline") {
    sendJson(res, 200, buildTimelineResponse(url));
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Timeline API listening on http://127.0.0.1:${PORT}`);
  console.log(`Loaded ${byKind.event.length} events and ${byKind.person.length} people from ${DATA_PATH}`);
});
