<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

type TimelineRecord = {
  title: string;
  unique_id: string;
  kind: "event" | "person";
  category: string;
  country?: string;
  start_date: string;
  end_date?: string;
  startYear: number;
  endYear: number;
};

type TimelineResponse = {
  range: { start: number; end: number; limit: number };
  bucketSizeYears: number;
  totals: { event: number; person: number };
  events: TimelineRecord[];
  people: TimelineRecord[];
};

type PositionedRecord = {
  record: TimelineRecord;
  row: number;
  left: number;
  width: number;
};

type CategoryTrack = {
  category: string;
  items: PositionedRecord[];
  count: number;
};

const startYear = ref(1700);
const endYear = ref(2026);
const limit = ref(56);
const response = ref<TimelineResponse | null>(null);
const loading = ref(false);
const error = ref("");

const span = computed(() => endYear.value - startYear.value);
const tickYears = computed(() => {
  const count = 7;
  const step = span.value / (count - 1);
  return Array.from({ length: count }, (_, index) => Math.round(startYear.value + step * index));
});

let requestId = 0;

function formatYear(year: number): string {
  return year < 0 ? `${Math.abs(year)} BCE` : `${year}`;
}

function formatRecordDates(record: TimelineRecord): string {
  return record.end_date ? `${record.start_date} - ${record.end_date}` : record.start_date;
}

function clampRange(): void {
  if (endYear.value <= startYear.value) {
    endYear.value = startYear.value + 1;
  }
}

function zoom(factor: number): void {
  const center = (startYear.value + endYear.value) / 2;
  const nextSpan = Math.min(Math.max(Math.round(span.value * factor), 10), 6000);
  startYear.value = Math.round(center - nextSpan / 2);
  endYear.value = Math.round(center + nextSpan / 2);
}

function shift(direction: number): void {
  const delta = Math.max(Math.round(span.value * 0.35), 1) * direction;
  startYear.value += delta;
  endYear.value += delta;
}

function positionRecord(record: TimelineRecord): Omit<PositionedRecord, "record" | "row"> {
  const itemStart = Math.max(record.startYear, startYear.value);
  const itemEnd = Math.min(record.endYear, endYear.value);
  const left = ((itemStart - startYear.value) / span.value) * 100;
  const width = ((itemEnd - itemStart) / span.value) * 100;

  return { left, width };
}

function packRows(records: TimelineRecord[]): PositionedRecord[] {
  const rows: Array<Array<{ left: number; right: number }>> = [];
  const gap = 0.35;

  return records.map((record) => {
    const position = positionRecord(record);
    const right = position.left + position.width;
    let row = rows.findIndex((rowItems) =>
      rowItems.every((item) => right + gap <= item.left || position.left >= item.right + gap),
    );

    if (row === -1) {
      row = rows.length;
      rows.push([]);
    }

    rows[row].push({ left: position.left, right });
    rows[row].sort((a, b) => a.left - b.left);

    return { record, row, ...position };
  });
}

function groupByCategory(records: TimelineRecord[]): CategoryTrack[] {
  const groups = new Map<string, TimelineRecord[]>();

  for (const record of records) {
    const category = record.category || "uncategorized";
    const group = groups.get(category);
    if (group) {
      group.push(record);
    } else {
      groups.set(category, [record]);
    }
  }

  return Array.from(groups.entries())
    .map(([category, recordsForCategory]) => ({
      category,
      items: packRows(recordsForCategory),
      count: recordsForCategory.length,
    }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

const eventTracks = computed(() => groupByCategory(response.value?.events ?? []));
const peopleTracks = computed(() => groupByCategory(response.value?.people ?? []));

function itemStyle(item: PositionedRecord): Record<string, string> {
  const left = `${item.left}%`;

  return {
    "--item-left": left,
    left,
    width: `${item.width}%`,
    top: `${8 + item.row * 54}px`,
  };
}

function wikipediaUrl(record: TimelineRecord): string {
  return `https://en.wikipedia.org/?curid=${encodeURIComponent(record.unique_id)}`;
}

function trackStyle(items: PositionedRecord[]): Record<string, string> {
  const rows = items.reduce((max, item) => Math.max(max, item.row + 1), 0);

  return {
    minHeight: `${Math.max(70, rows * 54 + 16)}px`,
  };
}

async function fetchTimeline(): Promise<void> {
  const id = ++requestId;
  loading.value = true;
  error.value = "";

  try {
    const params = new URLSearchParams({
      start: String(startYear.value),
      end: String(endYear.value),
      limit: String(limit.value),
    });
    const result = await fetch(`/api/timeline?${params.toString()}`);
    if (!result.ok) {
      throw new Error(`API returned ${result.status}`);
    }
    const data = (await result.json()) as TimelineResponse;
    if (id === requestId) {
      response.value = data;
    }
  } catch (err) {
    if (id === requestId) {
      error.value = err instanceof Error ? err.message : "Unable to load timeline";
    }
  } finally {
    if (id === requestId) {
      loading.value = false;
    }
  }
}

watch([startYear, endYear, limit], () => {
  clampRange();
  void fetchTimeline();
});

onMounted(() => {
  void fetchTimeline();
});
</script>

<template>
  <main class="app-shell">
    <header class="top-bar">
      <div>
        <h1>Wiki History</h1>
        <p v-if="response">
          {{ response.totals.event.toLocaleString() }} events and
          {{ response.totals.person.toLocaleString() }} people indexed from out.jsonl
        </p>
      </div>

      <div class="toolbar" aria-label="Timeline controls">
        <button type="button" title="Move earlier" @click="shift(-1)">&lt;</button>
        <button type="button" title="Zoom out" @click="zoom(1.7)">-</button>
        <button type="button" title="Zoom in" @click="zoom(0.55)">+</button>
        <button type="button" title="Move later" @click="shift(1)">&gt;</button>
      </div>
    </header>

    <section class="range-panel" aria-label="Visible date range">
      <label>
        <span>Start</span>
        <input v-model.number="startYear" type="number" step="1" />
      </label>
      <label>
        <span>End</span>
        <input v-model.number="endYear" type="number" step="1" />
      </label>
      <label>
        <span>Items per section</span>
        <input v-model.number="limit" type="range" min="12" max="120" step="4" />
        <strong>{{ limit }}</strong>
      </label>
    </section>

    <section class="timeline-frame" aria-label="Historical timeline">
      <div class="axis-row">
        <div class="axis" aria-hidden="true">
          <span v-for="year in tickYears" :key="year">{{ formatYear(year) }}</span>
        </div>
      </div>

      <section class="timeline-section">
        <div class="section-heading">
          <h2>Events</h2>
          <span>{{ response?.events.length ?? 0 }} shown in {{ eventTracks.length }} categories</span>
        </div>

        <section v-for="track in eventTracks" :key="`event-${track.category}`" class="category-lane">
          <div class="lane-heading">
            <h3>{{ track.category }}</h3>
            <span>{{ track.count }} shown</span>
          </div>
          <div class="track event-track" :style="trackStyle(track.items)">
            <article
              v-for="item in track.items"
              :key="item.record.unique_id"
              class="timeline-item event-item"
              :style="itemStyle(item)"
              :title="`${item.record.title} (${item.record.start_date}${item.record.end_date ? ` - ${item.record.end_date}` : ''})`"
            >
              <a :href="wikipediaUrl(item.record)" target="_blank" rel="noreferrer">
                {{ item.record.title }}
              </a>
              <span>{{ formatRecordDates(item.record) }}</span>
            </article>
          </div>
        </section>
      </section>

      <section class="timeline-section">
        <div class="section-heading">
          <h2>People</h2>
          <span>{{ response?.people.length ?? 0 }} shown in {{ peopleTracks.length }} categories</span>
        </div>

        <section v-for="track in peopleTracks" :key="`person-${track.category}`" class="category-lane">
          <div class="lane-heading">
            <h3>{{ track.category }}</h3>
            <span>{{ track.count }} shown</span>
          </div>
          <div class="track people-track" :style="trackStyle(track.items)">
            <article
              v-for="item in track.items"
              :key="item.record.unique_id"
              class="timeline-item person-item"
              :style="itemStyle(item)"
              :title="`${item.record.title} (${item.record.start_date}${item.record.end_date ? ` - ${item.record.end_date}` : ''})`"
            >
              <a :href="wikipediaUrl(item.record)" target="_blank" rel="noreferrer">
                {{ item.record.title }}
              </a>
              <span>{{ formatRecordDates(item.record) }}</span>
            </article>
          </div>
        </section>
      </section>

      <p v-if="loading" class="status">Loading visible range...</p>
      <p v-if="error" class="status error">{{ error }}</p>
    </section>
  </main>
</template>
