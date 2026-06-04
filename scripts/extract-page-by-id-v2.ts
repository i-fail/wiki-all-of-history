import { createWriteStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { once } from "node:events";
import { resolve } from "node:path";
import type { FileHandle } from "node:fs/promises";

const [inputPath, pageId, outputPath] = process.argv.slice(2);

if (!inputPath || !pageId || !outputPath) {
  console.error("Usage: bun scripts/extract-page-by-id-v2.ts <input.xml> <page-id> <output.xml>");
  process.exit(1);
}

if (!/^\d+$/.test(pageId)) {
  console.error("Page id must be numeric.");
  process.exit(1);
}

if (resolve(inputPath) === resolve(outputPath)) {
  console.error("Input and output paths must be different.");
  process.exit(1);
}

const chunkSize = 8 * 1024 * 1024;
const pageOpen = Buffer.from("<page>", "utf8");
const pageClose = Buffer.from("</page>", "utf8");
const pageCloseLength = pageClose.length;
const pageIdMarker = Buffer.from(`<id>${pageId}</id>`, "utf8");
const revisionOpen = Buffer.from("<revision>", "utf8");

async function main(): Promise<void> {
  const file = await open(inputPath, "r");

  try {
    const size = (await stat(inputPath)).size;
    const firstPageOffset = await findForward(file, pageOpen, 0, size);
    if (firstPageOffset === undefined) {
      throw new Error("Could not find <page> in input XML.");
    }

    const lastPageCloseOffset = await findBackward(file, pageClose, size, 0);
    if (lastPageCloseOffset === undefined) {
      throw new Error("Could not find </page> in input XML.");
    }

    const pageRange = await findPageRangeById(file, pageId, size);
    if (!pageRange) {
      console.error(`Page id ${pageId} was not found in ${inputPath}.`);
      process.exitCode = 2;
      return;
    }

    const output = createWriteStream(outputPath);
    await copyRange(file, output, 0, firstPageOffset);
    await copyRange(file, output, pageRange.start, pageRange.end);
    await copyRange(file, output, lastPageCloseOffset + pageCloseLength, size);
    output.end();
    await once(output, "finish");

    console.error(`Extracted page id ${pageId} to ${outputPath}`);
  } finally {
    await file.close();
  }
}

async function findPageRangeById(
  file: FileHandle,
  targetPageId: string,
  size: number,
): Promise<{ start: number; end: number } | undefined> {
  let searchFrom = 0;

  while (searchFrom < size) {
    const idOffset = await findForward(file, pageIdMarker, searchFrom, size);
    if (idOffset === undefined) {
      return undefined;
    }

    const pageStart = await findBackward(file, pageOpen, idOffset, 0);
    const pageCloseStart = await findForward(file, pageClose, idOffset + pageIdMarker.length, size);
    if (pageStart === undefined || pageCloseStart === undefined) {
      return undefined;
    }

    const headerEnd = await findForward(file, revisionOpen, pageStart, pageCloseStart);
    const pageHeader = await readRange(file, pageStart, headerEnd ?? pageCloseStart);
    const pageLevelId = pageHeader.toString("utf8").match(/<id>(\d+)<\/id>/)?.[1];

    if (pageLevelId === targetPageId) {
      return { start: pageStart, end: pageCloseStart + pageCloseLength };
    }

    searchFrom = pageCloseStart + pageCloseLength;
  }

  return undefined;
}

async function findForward(
  file: FileHandle,
  marker: Buffer,
  from: number,
  to: number,
): Promise<number | undefined> {
  let position = from;
  let carry = Buffer.alloc(0);

  while (position < to) {
    const length = Math.min(chunkSize, to - position);
    const chunk = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(chunk, 0, length, position);
    if (bytesRead === 0) {
      break;
    }

    const data = bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead);
    const combined = carry.length > 0 ? Buffer.concat([carry, data]) : data;
    const found = combined.indexOf(marker);
    if (found !== -1) {
      return position - carry.length + found;
    }

    carry = combined.subarray(Math.max(0, combined.length - marker.length + 1));
    position += bytesRead;
  }

  return undefined;
}

async function findBackward(
  file: FileHandle,
  marker: Buffer,
  from: number,
  to: number,
): Promise<number | undefined> {
  let end = from;
  let carry = Buffer.alloc(0);

  while (end > to) {
    const start = Math.max(to, end - chunkSize);
    const length = end - start;
    const chunk = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(chunk, 0, length, start);
    if (bytesRead === 0) {
      break;
    }

    const data = bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead);
    const combined = carry.length > 0 ? Buffer.concat([data, carry]) : data;
    const found = combined.lastIndexOf(marker);
    if (found !== -1) {
      return start + found;
    }

    carry = data.subarray(0, Math.min(marker.length - 1, data.length));
    end = start;
  }

  return undefined;
}

async function readRange(file: FileHandle, start: number, end: number): Promise<Buffer> {
  const length = end - start;
  const buffer = Buffer.allocUnsafe(length);
  const { bytesRead } = await file.read(buffer, 0, length, start);
  return bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead);
}

async function copyRange(
  file: FileHandle,
  output: NodeJS.WritableStream,
  start: number,
  end: number,
): Promise<void> {
  let position = start;

  while (position < end) {
    const length = Math.min(chunkSize, end - position);
    const chunk = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(chunk, 0, length, position);
    if (bytesRead === 0) {
      break;
    }

    const data = bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead);
    if (!output.write(data)) {
      await once(output, "drain");
    }
    position += bytesRead;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
