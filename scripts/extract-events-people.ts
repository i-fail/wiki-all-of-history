import { createReadStream, createWriteStream, statSync } from "node:fs";
import { once } from "node:events";

type ExtractedRecord = {
  title: string;
  unique_id: string;
  kind: "person" | "event";
  category: string;
  country?: string;
  start_date: string;
  end_date?: string;
};

type Page = {
  title: string;
  id: string;
  ns: string;
  redirect: boolean;
  text: string;
};

type Infobox = {
  name: string;
  params: Map<string, string>;
};

const inputPath = process.argv[2] ?? "1000.xml";
const outputPath = process.argv[3] ?? "events-people.jsonl";

const personInfoboxNames = [
  "person",
  "officeholder",
  "philosopher",
  "scientist",
  "writer",
  "artist",
  "musical artist",
  "actor",
  "military person",
  "politician",
  "academic",
  "sportsperson",
  "athlete",
  "royalty",
  "saint",
  "theologian",
];

const eventInfoboxNames = [
  "event",
  "civil conflict",
  "military conflict",
  "war",
  "battle",
  "terrorist attack",
  "natural disaster",
  "election",
  "holiday",
  "recurring event",
];

const categoryRules = [
  {
    category: "sport",
    patterns: [
      "sport",
      "sports",
      "athlete",
      "athletes",
      "tennis",
      "football",
      "basketball",
      "baseball",
      "rugby",
      "olympic",
      "olympics",
      "champions",
      "players",
    ],
  },
  {
    category: "philosophy",
    patterns: ["philosopher", "philosophers", "philosophy", "ethicist", "metaphysician", "logician"],
  },
  {
    category: "arts",
    patterns: ["artist", "artists", "actor", "actors", "film", "cinema", "director", "screenwriter", "painter"],
  },
  {
    category: "science",
    patterns: [
      "scientist",
      "science",
      "mathematician",
      "mathematicians",
      "physicist",
      "physicists",
      "chemist",
      "chemists",
      "biologist",
      "biologists",
      "computer scientist",
      "inventor",
      "inventors",
      "engineer",
      "engineers",
    ],
  },
  {
    category: "literature",
    patterns: ["writer", "writers", "novelist", "novelists", "poet", "poets", "essayist", "playwright", "author"],
  },
  {
    category: "music",
    patterns: ["music", "musician", "musicians", "composer", "singer", "songwriter", "band"],
  },
  {
    category: "religion",
    patterns: ["religion", "religious", "saint", "saints", "theologian", "prophet", "priest", "rabbi", "pope"],
  },
  {
    category: "politics",
    patterns: [
      "officeholder",
      "politician",
      "politics",
      "president",
      "presidents",
      "minister",
      "ministers",
      "governor",
      "senator",
      "representative",
      "election",
      "elections",
      "party",
      "government",
      "monarch",
      "king",
      "queen",
    ],
  },
  {
    category: "war",
    patterns: [
      "war",
      "wars",
      "battle",
      "battles",
      "military",
      "conflict",
      "revolutionary",
      "civil war",
      "army",
      "navy",
      "air force",
      "soldier",
      "general",
    ],
  },
  {
    category: "crime",
    patterns: ["criminal", "crime", "assassination", "murder", "terrorist", "attack", "trial"],
  },
  {
    category: "disaster",
    patterns: ["disaster", "earthquake", "flood", "hurricane", "storm", "wildfire", "accident", "pandemic"],
  },
  {
    category: "business",
    patterns: ["business", "businesspeople", "entrepreneur", "investor", "industrialist", "executive"],
  },
];

const countryAliases = [
  ["United States", "United States", "U.S.", "US", "USA", "United States of America", "American"],
  ["United Kingdom", "United Kingdom", "UK", "U.K.", "Britain", "Great Britain", "British", "England", "English", "Scotland", "Scottish", "Wales", "Welsh", "Northern Ireland"],
  ["France", "France", "French"],
  ["Germany", "Germany", "German", "Prussia", "Prussian", "Nazi Germany"],
  ["Italy", "Italy", "Italian"],
  ["Spain", "Spain", "Spanish"],
  ["Portugal", "Portugal", "Portuguese"],
  ["Russia", "Russia", "Russian", "Soviet", "Soviet Union", "USSR"],
  ["China", "China", "Chinese"],
  ["Japan", "Japan", "Japanese"],
  ["India", "India", "Indian"],
  ["Canada", "Canada", "Canadian"],
  ["Australia", "Australia", "Australian"],
  ["Brazil", "Brazil", "Brazilian"],
  ["Mexico", "Mexico", "Mexican"],
  ["Argentina", "Argentina", "Argentine", "Argentinian"],
  ["Greece", "Greece", "Greek", "Macedon", "Macedonian"],
  ["Turkey", "Turkey", "Turkish", "Ottoman Empire", "Ottoman"],
  ["Iran", "Iran", "Iranian", "Persia", "Persian"],
  ["Iraq", "Iraq", "Iraqi"],
  ["Israel", "Israel", "Israeli"],
  ["Egypt", "Egypt", "Egyptian"],
  ["South Africa", "South Africa", "South African"],
  ["Nigeria", "Nigeria", "Nigerian"],
  ["Algeria", "Algeria", "Algerian"],
  ["Morocco", "Morocco", "Moroccan"],
  ["Ethiopia", "Ethiopia", "Ethiopian"],
  ["Kenya", "Kenya", "Kenyan"],
  ["Netherlands", "Netherlands", "Dutch"],
  ["Belgium", "Belgium", "Belgian"],
  ["Switzerland", "Switzerland", "Swiss"],
  ["Austria", "Austria", "Austrian"],
  ["Sweden", "Sweden", "Swedish"],
  ["Norway", "Norway", "Norwegian"],
  ["Denmark", "Denmark", "Danish"],
  ["Finland", "Finland", "Finnish"],
  ["Poland", "Poland", "Polish"],
  ["Ukraine", "Ukraine", "Ukrainian"],
  ["Ireland", "Ireland", "Irish"],
  ["Czech Republic", "Czech Republic", "Czech", "Czechoslovakia", "Czechoslovak"],
  ["Hungary", "Hungary", "Hungarian"],
  ["Romania", "Romania", "Romanian"],
  ["Bulgaria", "Bulgaria", "Bulgarian"],
  ["Serbia", "Serbia", "Serbian", "Yugoslavia", "Yugoslav"],
  ["Croatia", "Croatia", "Croatian"],
  ["Ghana", "Ghana", "Ghanaian"],
  ["Chile", "Chile", "Chilean"],
  ["Peru", "Peru", "Peruvian"],
  ["Colombia", "Colombia", "Colombian"],
  ["Venezuela", "Venezuela", "Venezuelan"],
  ["Cuba", "Cuba", "Cuban"],
  ["South Korea", "South Korea", "Korean", "Korea"],
  ["North Korea", "North Korea"],
  ["Vietnam", "Vietnam", "Vietnamese"],
  ["Thailand", "Thailand", "Thai"],
  ["Indonesia", "Indonesia", "Indonesian"],
  ["Philippines", "Philippines", "Filipino", "Philippine"],
  ["Pakistan", "Pakistan", "Pakistani"],
  ["Bangladesh", "Bangladesh", "Bangladeshi"],
  ["Afghanistan", "Afghanistan", "Afghan"],
  ["Saudi Arabia", "Saudi Arabia", "Saudi"],
  ["Syria", "Syria", "Syrian"],
  ["Lebanon", "Lebanon", "Lebanese"],
] as const;

async function main() {
  const output = createWriteStream(outputPath, { encoding: "utf8" });
  const totalBytes = statSync(inputPath).size;
  let bytesRead = 0;
  let count = 0;

  for await (const page of readPages(inputPath, (read) => {
    bytesRead = read;
  })) {
    const record = extractRecord(page);
    if (!record) {
      continue;
    }

    if (!output.write(`${JSON.stringify(record)}\n`)) {
      await once(output, "drain");
    }
    count += 1;
    if (count % 1000 === 0) {
      console.log(`Extracted ${count} records so far (${formatPercent(bytesRead, totalBytes)}%)...`);
    }
  }

  output.end();
  await once(output, "finish");
  console.error(`Extracted ${count} records to ${outputPath}`);
}

async function* readPages(path: string, onProgress?: (bytesRead: number) => void): AsyncGenerator<Page> {
  const stream = createReadStream(path, { encoding: "utf8" });
  let buffer = "";
  let bytesRead = 0;

  for await (const chunk of stream) {
    bytesRead += Buffer.byteLength(chunk, "utf8");
    onProgress?.(bytesRead);
    buffer += chunk;

    while (true) {
      const start = buffer.indexOf("<page>");
      const end = buffer.indexOf("</page>", start);

      if (start === -1) {
        buffer = keepTail(buffer);
        break;
      }

      if (end === -1) {
        buffer = buffer.slice(start);
        break;
      }

      const pageXml = buffer.slice(start, end + "</page>".length);
      buffer = buffer.slice(end + "</page>".length);

      const page = parsePage(pageXml);
      if (page) {
        yield page;
      }
    }
  }
}

function keepTail(value: string): string {
  return value.length > 10_000 ? value.slice(-10_000) : value;
}

function formatPercent(bytesRead: number, totalBytes: number): string {
  if (totalBytes <= 0) {
    return "0.00";
  }

  return Math.min(100, (bytesRead / totalBytes) * 100).toFixed(2);
}

function parsePage(xml: string): Page | null {
  const title = readTag(xml, "title");
  const ns = readTag(xml, "ns");
  const id = readTag(xml, "id");
  const textMatch = xml.match(/<text\b[^>]*>([\s\S]*?)<\/text>/);

  if (!title || !id || !textMatch) {
    return null;
  }

  return {
    title: decodeXml(title),
    id,
    ns: ns ?? "",
    redirect: /<redirect\b/i.test(xml),
    text: decodeXml(textMatch[1]),
  };
}

function readTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return match?.[1]?.trim() ?? null;
}

function extractRecord(page: Page): ExtractedRecord | null {
  if (page.ns !== "0" || page.redirect) {
    return null;
  }

  const infoboxes = findInfoboxes(page.text);
  const categories = extractCategories(page.text);
  for (const infobox of infoboxes) {
    const name = infobox.name.toLowerCase();
    const isPerson =
      personInfoboxNames.some((candidate) => name.includes(candidate)) ||
      infobox.params.has("birth_date") ||
      infobox.params.has("death_date");

    if (isPerson) {
      const startDate = normalizeDate(infobox.params.get("birth_date"));
      const endDate = normalizeDate(infobox.params.get("death_date"));
      if (!startDate) {
        continue;
      }

      return compactRecord({
        title: page.title,
        unique_id: page.id,
        kind: "person",
        category: classify(page.title, "person", infobox, categories),
        country: extractCountry("person", infobox, categories),
        start_date: startDate,
        end_date: endDate,
      });
    }

    const isEvent =
      eventInfoboxNames.some((candidate) => name.includes(candidate)) ||
      infobox.params.has("start_date") ||
      infobox.params.has("end_date") ||
      infobox.params.has("disbanded") ||
      infobox.params.has("dissolved");

    if (isEvent) {
      const rawStart =
        infobox.params.get("start_date") ??
        infobox.params.get("date") ??
        infobox.params.get("dates") ??
        infobox.params.get("begins");
      const rawEnd =
        infobox.params.get("end_date") ??
        infobox.params.get("ends") ??
        infobox.params.get("disbanded") ??
        infobox.params.get("dissolved");
      const range = normalizeDateRange(rawStart);
      const startDate = range?.[0] ?? normalizeDate(rawStart);
      const endDate = normalizeDate(rawEnd) ?? range?.[1];
      if (!startDate) {
        continue;
      }

      return compactRecord({
        title: page.title,
        unique_id: page.id,
        kind: "event",
        category: classify(page.title, "event", infobox, categories),
        country: extractCountry("event", infobox, categories),
        start_date: startDate,
        end_date: endDate,
      });
    }
  }

  return null;
}

function extractCategories(text: string): string[] {
  const categories: string[] = [];
  const re = /\[\[Category:([^\]|]+)(?:\|[^\]]*)?\]\]/gi;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text))) {
    categories.push(cleanValue(match[1]).toLowerCase());
  }

  return categories;
}

function classify(title: string, kind: "person" | "event", infobox: Infobox, categories: string[]): string {
  const infoboxName = infobox.name.toLowerCase();
  const directCategory = classifyInfobox(kind, infoboxName);
  if (directCategory) {
    return directCategory;
  }

  const signals = [infobox.name, title, ...categories].join(" ").toLowerCase();

  if (kind === "event" && /infobox\s+(military conflict|civil conflict|war|battle)/i.test(infobox.name)) {
    return "war";
  }

  for (const rule of categoryRules) {
    if (rule.patterns.some((pattern) => hasWord(signals, pattern))) {
      return rule.category;
    }
  }

  return kind === "person" ? "biography" : "event";
}

function classifyInfobox(kind: "person" | "event", infoboxName: string): string | undefined {
  if (kind === "event" && /(military conflict|civil conflict|war|battle)/.test(infoboxName)) {
    return "war";
  }

  if (/(tennis|football|basketball|baseball|rugby|sport|athlete)/.test(infoboxName)) {
    return "sport";
  }
  if (/officeholder|politician|royalty/.test(infoboxName)) {
    return "politics";
  }
  if (/philosopher/.test(infoboxName)) {
    return "philosophy";
  }
  if (/scientist|academic/.test(infoboxName)) {
    return "science";
  }
  if (/writer/.test(infoboxName)) {
    return "literature";
  }
  if (/musical artist/.test(infoboxName)) {
    return "music";
  }
  if (/artist|actor/.test(infoboxName)) {
    return "arts";
  }
  if (/religious biography|saint|theologian/.test(infoboxName)) {
    return "religion";
  }

  return undefined;
}

function hasWord(value: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\ /g, "\\s+");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(value);
}

function compactRecord(record: ExtractedRecord): ExtractedRecord {
  if (!record.country) {
    delete record.country;
  }
  if (!record.end_date) {
    delete record.end_date;
  }
  return record;
}

function extractCountry(kind: "person" | "event", infobox: Infobox, categories: string[]): string | undefined {
  const orderedSources =
    kind === "person"
      ? [
          "nationality",
          "citizenship",
          "birth_place",
          "death_place",
          "residence",
          "resting_place",
        ]
      : [
          "place",
          "location",
          "country",
          "territory",
          "combatant1",
          "combatant2",
          "combatant3",
          "participants",
          "partof",
        ];

  const countries = new Set<string>();
  for (const source of orderedSources) {
    addCountries(countries, infobox.params.get(source));
  }

  if (kind === "event" || countries.size === 0) {
    addCountries(countries, categories.join(" "));
  }

  const result = Array.from(countries);
  return result.length > 0 ? result.join(", ") : undefined;
}

function addCountries(countries: Set<string>, raw: string | undefined): void {
  if (!raw) {
    return;
  }

  const text = cleanValue(raw).replace(/\s+/g, " ");
  for (const [country, ...aliases] of countryAliases) {
    if (aliases.some((alias) => hasWord(text, alias))) {
      countries.add(country);
    }
  }
}

function findInfoboxes(text: string): Infobox[] {
  const infoboxes: Infobox[] = [];
  const re = /\{\{\s*Infobox\b/gi;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text))) {
    const block = readBalancedTemplate(text, match.index);
    if (!block) {
      continue;
    }

    const infobox = parseInfobox(block);
    if (infobox) {
      infoboxes.push(infobox);
    }

    re.lastIndex = match.index + block.length;
  }

  return infoboxes;
}

function readBalancedTemplate(text: string, start: number): string | null {
  let depth = 0;

  for (let i = start; i < text.length - 1; i += 1) {
    const pair = text.slice(i, i + 2);
    if (pair === "{{") {
      depth += 1;
      i += 1;
      continue;
    }

    if (pair === "}}") {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function parseInfobox(block: string): Infobox | null {
  const body = block.slice(2, -2);
  const parts = splitTopLevel(body, "|");
  const name = cleanValue(parts.shift() ?? "").trim();
  if (!/^infobox\b/i.test(name)) {
    return null;
  }

  const params = new Map<string, string>();
  for (const part of parts) {
    const equals = indexOfTopLevel(part, "=");
    if (equals === -1) {
      continue;
    }

    const key = cleanValue(part.slice(0, equals)).trim().toLowerCase().replace(/\s+/g, "_");
    const value = part.slice(equals + 1).trim();
    if (key) {
      params.set(key, value);
    }
  }

  return { name, params };
}

function splitTopLevel(value: string, separator: string): string[] {
  const parts: string[] = [];
  let templateDepth = 0;
  let linkDepth = 0;
  let current = "";

  for (let i = 0; i < value.length; i += 1) {
    const pair = value.slice(i, i + 2);
    if (pair === "{{") {
      templateDepth += 1;
      current += pair;
      i += 1;
      continue;
    }
    if (pair === "}}" && templateDepth > 0) {
      templateDepth -= 1;
      current += pair;
      i += 1;
      continue;
    }
    if (pair === "[[") {
      linkDepth += 1;
      current += pair;
      i += 1;
      continue;
    }
    if (pair === "]]" && linkDepth > 0) {
      linkDepth -= 1;
      current += pair;
      i += 1;
      continue;
    }

    if (value[i] === separator && templateDepth === 0 && linkDepth === 0) {
      parts.push(current);
      current = "";
      continue;
    }

    current += value[i];
  }

  parts.push(current);
  return parts;
}

function indexOfTopLevel(value: string, needle: string): number {
  let templateDepth = 0;
  let linkDepth = 0;

  for (let i = 0; i < value.length; i += 1) {
    const pair = value.slice(i, i + 2);
    if (pair === "{{") {
      templateDepth += 1;
      i += 1;
      continue;
    }
    if (pair === "}}" && templateDepth > 0) {
      templateDepth -= 1;
      i += 1;
      continue;
    }
    if (pair === "[[") {
      linkDepth += 1;
      i += 1;
      continue;
    }
    if (pair === "]]" && linkDepth > 0) {
      linkDepth -= 1;
      i += 1;
      continue;
    }

    if (value[i] === needle && templateDepth === 0 && linkDepth === 0) {
      return i;
    }
  }

  return -1;
}

function normalizeDate(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }

  const templateDate = extractTemplateDate(raw);
  if (templateDate) {
    return templateDate;
  }

  const cleaned = cleanValue(raw)
    .replace(/\([^)]*aged[^)]*\)/gi, "")
    .replace(/\bcirca\b/gi, "c.")
    .replace(/\b(?:date|access-date)\s*=\s*[A-Za-z]+\s+\d{4}\b/gi, " ")
    .replace(/\b[a-z_][a-z0-9_ -]*=/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || /^(?:unknown|date unknown|yyyy|\?|c\.?\s*\?)$/i.test(cleaned) || /\bsee\b/i.test(cleaned)) {
    return undefined;
  }

  const textDateRange = parseTextDateRangeWithTrailingEra(cleaned);
  if (textDateRange) {
    return textDateRange[0];
  }

  const sharedMonthRange = parseDayRangeWithSharedMonthYear(cleaned);
  if (sharedMonthRange) {
    return sharedMonthRange[0];
  }

  const compactRange = parseCompactYearRangeWithTrailingEra(cleaned);
  if (compactRange) {
    return compactRange[0];
  }

  const iso = cleaned.match(/(^|[^\d])(-?\d{1,4})-(\d{1,2})-(\d{1,2})(?!\d)/);
  if (iso) {
    return formatDate(iso[2], iso[3], iso[4]);
  }

  const textDate = parseTextDate(cleaned);
  if (textDate) {
    return textDate;
  }

  const yearBc = cleaned.match(/\b(\d{1,4})\s*(BC|BCE)\b/i);
  if (yearBc) {
    return `${yearBc[1]} ${yearBc[2].toUpperCase()}`;
  }

  const adYear = cleaned.match(/\b(?:AD|CE)\s*(\d{1,4})\b/i) ?? cleaned.match(/\b(\d{1,4})\s*(?:AD|CE)\b/i);
  if (adYear) {
    return adYear[1];
  }

  const plainYear = extractFirstPlainYear(cleaned);
  if (plainYear) {
    return plainYear;
  }

  return undefined;
}

function normalizeDateRange(raw: string | undefined): [string, string | undefined] | undefined {
  if (!raw) {
    return undefined;
  }

  const cleaned = cleanValue(raw).replace(/\s+/g, " ").trim();
  const compactRange = parseCompactYearRangeWithTrailingEra(cleaned);
  if (compactRange) {
    return compactRange;
  }

  const textDateRange = parseTextDateRangeWithTrailingEra(cleaned);
  if (textDateRange) {
    return textDateRange;
  }

  const sharedMonthRange = parseDayRangeWithSharedMonthYear(cleaned);
  if (sharedMonthRange) {
    return sharedMonthRange;
  }

  const parts = cleaned.split(/\s+-\s+/);
  if (parts.length < 2) {
    return undefined;
  }

  const endRaw = parts.slice(1).join(" - ");
  const trailingEra = endRaw.match(/\b(BC|BCE)\b/i)?.[1].toUpperCase();
  const startRaw =
    trailingEra && !/\b(?:BC|BCE|AD|CE)\b/i.test(parts[0]) ? `${parts[0]} ${trailingEra}` : parts[0];
  const startDate = normalizeDate(startRaw);
  const endDate = normalizeDate(endRaw);
  return startDate ? [startDate, endDate] : undefined;
}

function parseCompactYearRangeWithTrailingEra(value: string): [string, string] | undefined {
  const match = value.match(/\b(\d{1,4})\s*-\s*(\d{1,4})\s*(BC|BCE)\b/i);
  if (!match) {
    return undefined;
  }

  const era = match[3].toUpperCase();
  return [`${match[1]} ${era}`, `${match[2]} ${era}`];
}

function parseTextDateRangeWithTrailingEra(value: string): [string, string] | undefined {
  const monthNames = Object.keys(months).join("|");
  const match = value.match(
    new RegExp(
      `\\b\\d{1,2}\\s+(?:${monthNames})\\s+(\\d{1,4})\\b\\s*(?:-|to|until)?\\s*\\d{1,2}\\s+(?:${monthNames})\\s+(\\d{1,4})\\s*(BC|BCE)\\b`,
      "i",
    ),
  );
  if (!match) {
    return undefined;
  }

  const era = match[3].toUpperCase();
  return [`${match[1]} ${era}`, `${match[2]} ${era}`];
}

function parseDayRangeWithSharedMonthYear(value: string): [string, string] | undefined {
  const monthNames = Object.keys(months).join("|");
  const match = value.match(
    new RegExp(`\\b(\\d{1,2})\\s*(?:-|to|until)\\s*(\\d{1,2})\\s+(${monthNames})\\s+(-?\\d{1,4})\\b`, "i"),
  );
  if (!match) {
    return undefined;
  }

  const month = months[match[3].toLowerCase()];
  const startDate = formatDate(match[4], month, match[1]);
  const endDate = formatDate(match[4], month, match[2]);
  return startDate && endDate ? [startDate, endDate] : undefined;
}

function extractTemplateDate(raw: string): string | undefined {
  const start = raw.indexOf("{{");
  if (start === -1) {
    return undefined;
  }

  const template = readBalancedTemplate(raw, start);
  if (!template) {
    return undefined;
  }

  const body = template.slice(2, -2);
  const parts = splitTopLevel(body, "|");
  const name = cleanValue(parts.shift() ?? "").trim().toLowerCase();
  const rawParts = parts.map((part) => part.trim()).filter(Boolean);

  if (!/(birth|death|start|end|date)/.test(name)) {
    for (const part of rawParts) {
      const nestedDate = extractTemplateDate(part);
      if (nestedDate) {
        return nestedDate;
      }
    }

    return undefined;
  }

  const cleanedParts = rawParts.map((part) => cleanValue(part).trim());
  const named = new Map<string, string>();
  const positional: string[] = [];

  for (const part of cleanedParts) {
    const equals = part.indexOf("=");
    if (equals > -1) {
      named.set(part.slice(0, equals).trim().toLowerCase().replace(/\s+/g, "_"), part.slice(equals + 1).trim());
      continue;
    }

    if (part) {
      positional.push(part);
    }
  }

  const namedYear = named.get("year") ?? named.get("yyyy") ?? named.get("y") ?? named.get("dt");
  const namedMonth = named.get("month") ?? named.get("mm") ?? named.get("m");
  const namedDay = named.get("day") ?? named.get("dd") ?? named.get("d");
  if (namedYear && namedMonth && namedDay) {
    return formatDate(namedYear, namedMonth, namedDay);
  }
  if (namedYear && /^-?\d{1,4}$/.test(namedYear)) {
    return namedYear;
  }

  const numbers = positional
    .map((part) => part.match(/^-?\d{1,4}$/)?.[0])
    .filter((part): part is string => Boolean(part));

  if (numbers.length >= 3) {
    return formatDate(numbers[0], numbers[1], numbers[2]);
  }

  if (numbers.length === 1) {
    return numbers[0];
  }

  for (const part of positional) {
    const textDate = parseTextDate(part);
    if (textDate) {
      return textDate;
    }
  }

  return undefined;
}

function parseTextDate(value: string): string | undefined {
  const bcYear = value.match(/\b(\d{1,4})\s*(BC|BCE)\b/i);
  if (bcYear) {
    return `${bcYear[1]} ${bcYear[2].toUpperCase()}`;
  }

  const monthNames = Object.keys(months).join("|");
  const monthFirst = value.match(new RegExp(`\\b(${monthNames})\\s+(\\d{1,2}),?\\s+(-?\\d{1,4})\\b`, "i"));
  if (monthFirst) {
    return formatDate(monthFirst[3], months[monthFirst[1].toLowerCase()], monthFirst[2]);
  }

  const dayFirst = value.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\s+(-?\\d{1,4})\\b`, "i"));
  if (dayFirst) {
    return formatDate(dayFirst[3], months[dayFirst[2].toLowerCase()], dayFirst[1]);
  }

  const monthYear = value.match(new RegExp(`\\b(${monthNames})\\s+(-?\\d{3,4})\\b`, "i"));
  if (monthYear) {
    return monthYear[2];
  }

  return undefined;
}

const months: Record<string, string> = {
  january: "01",
  jan: "01",
  february: "02",
  feb: "02",
  march: "03",
  mar: "03",
  april: "04",
  apr: "04",
  may: "05",
  june: "06",
  jun: "06",
  july: "07",
  jul: "07",
  august: "08",
  aug: "08",
  september: "09",
  sep: "09",
  sept: "09",
  october: "10",
  oct: "10",
  november: "11",
  nov: "11",
  december: "12",
  dec: "12",
};

function extractFirstPlainYear(value: string): string | undefined {
  const withoutNoise = value
    .replace(/\bc\.|ca\.?|approx\.?|approximately|about|around|early|mid|late|fl\./gi, " ")
    .replace(/[?[\]]/g, " ");
  const year = withoutNoise.match(/(^|[^\d])(\d{3,4})(?!\d)/);
  return year?.[2];
}

function formatDate(year: string, month: string, day: string): string | undefined {
  const parsedYear = Number.parseInt(year, 10);
  const parsedMonth = parseMonth(month);
  const parsedDay = Number.parseInt(day, 10);

  if (!Number.isInteger(parsedYear) || !Number.isInteger(parsedMonth) || !Number.isInteger(parsedDay)) {
    return undefined;
  }
  if (parsedMonth < 1 || parsedMonth > 12 || parsedDay < 1 || parsedDay > 31) {
    return undefined;
  }

  const maxDays = [31, isLeapYear(parsedYear) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][parsedMonth - 1];
  if (parsedDay > maxDays) {
    return undefined;
  }

  return `${year.padStart(4, "0")}-${String(parsedMonth).padStart(2, "0")}-${String(parsedDay).padStart(2, "0")}`;
}

function parseMonth(value: string): number {
  const normalized = value.trim().toLowerCase();
  return Number.parseInt(months[normalized] ?? normalized, 10);
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function cleanValue(value: string): string {
  return simplifyTemplates(value)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref\b[\s\S]*?<\/ref>/gi, "")
    .replace(/<ref\b[^/]*\/>/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\{\{nowrap\|([\s\S]*?)\}\}/gi, "$1")
    .replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, "$1")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/''+/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;|–/g, "-")
    .replace(/&mdash;|—/g, "-")
    .trim();
}

function simplifyTemplates(value: string): string {
  let result = value
    .replace(/\{\{\s*(snd|snds|spaced ndash)\s*\}\}/gi, " - ")
    .replace(/\{\{\s*(efn|refn|sfn|sfnm|harvnb|r)\b[\s\S]*?\}\}/gi, "")
    .replace(/\{\{\s*circa\s*\|([^}|]+)[^}]*\}\}/gi, "c. $1");

  for (let i = 0; i < 6; i += 1) {
    const next = result
      .replace(/\{\{\s*(nowrap|small|birth-date|death-date|birth date|death date)\s*\|([^{}|]+)(?:\|[^{}]*)?\}\}/gi, "$2")
      .replace(/\{\{\s*([^{}|]+)\s*\|([^{}|]+)(?:\|[^{}]*)?\}\}/g, "$2")
      .replace(/\{\{\s*[^{}|]+\s*\}\}/g, "");

    if (next === result) {
      break;
    }
    result = next;
  }

  return result;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
