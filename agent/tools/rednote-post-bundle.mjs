#!/usr/bin/env node
/**
 * Standard `rednote-steward` (`post.json` + `media-lineage.json`) artifact bundle builder,
 * byte-accurate validator, and optional queue handoff (`xhs-ops prepare`) for OPL SlideForge.
 *
 * Matches `rednote-steward/src/lib/package.mjs` and `src/lib/lineage.mjs` 1-to-1 with zero external npm dependencies.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const REDNOTE_HANDOFF_SCHEMA = 'opl_slideforge_rednote_handoff.v1';
const ACCOUNT_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SERIES_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NOTE_ID_RE = /^[a-f0-9]{24}$/i;
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export function unicodeLength(value) {
  return [...String(value ?? '')].length;
}

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

export async function hashFileSha256(filePath) {
  const bytes = await fsp.readFile(filePath);
  return sha256Hex(bytes);
}

export function atomicWriteBytesSync(filePath, bytes, mode = 0o644) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const nonce = randomBytes(4).toString('hex');
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}-${nonce}`);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, 'utf8');
    fs.writeFileSync(fd, buf);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, filePath);
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup error
    }
    throw error;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

export async function withExclusiveLockFile(lockPath, fn, { staleMs = 60_000, timeoutMs = 10_000, pollMs = 25 } = {}) {
  const dir = path.dirname(lockPath);
  await fsp.mkdir(dir, { recursive: true });
  const token = `${process.pid}:${Date.now()}:${randomBytes(4).toString('hex')}`;
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx', 0o600);
      try {
        const meta = JSON.stringify({ pid: process.pid, token, acquired_at: Date.now() });
        fs.writeFileSync(fd, meta, 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (error) {
      if (!error || error.code !== 'EEXIST') {
        throw error;
      }
      let shouldReclaim = false;
      try {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const parsed = JSON.parse(raw);
        const ageMs = Date.now() - Number(parsed?.acquired_at ?? 0);
        if (!isProcessAlive(Number(parsed?.pid)) || ageMs > staleMs) {
          shouldReclaim = true;
        }
      } catch {
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > staleMs) {
            shouldReclaim = true;
          }
        } catch {
          // lock disappeared
        }
      }
      if (shouldReclaim) {
        try {
          fs.unlinkSync(lockPath);
          continue;
        } catch {
          // raced with another reclaimer
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(`LOCK_TIMEOUT: timed out acquiring lock ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      const raw = fs.readFileSync(lockPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed?.token === token) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // already removed
    }
  }
}

export function detectImageFormat(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function extractAndCleanHashtags(rawBody, explicitTopics = []) {
  const topics = [];
  const pushTopic = (raw) => {
    const cleaned = String(raw ?? '').trim().replace(/^#+/, '').replace(/#/g, '').trim();
    if (cleaned && !cleaned.includes(',') && !topics.includes(cleaned)) {
      topics.push(cleaned);
    }
  };
  for (const item of explicitTopics) pushTopic(item);

  const rawText = String(rawBody ?? '').replace(/\r\n?/g, '\n');
  const extractedLines = [];
  for (const line of rawText.split('\n')) {
    const cleanedLine = line.replace(/(^|\s)#([^\s#,，。！？!?;；]+)/g, (_match, prefix, tag) => {
      pushTopic(tag);
      return prefix;
    }).replace(/[ \t]+$/g, '');
    extractedLines.push(cleanedLine);
  }
  const cleanBody = extractedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return {
    body: cleanBody,
    topics: topics.slice(0, 10),
  };
}

export function lineageFingerprint(entries = []) {
  return entries.map(({ sourceSha256, derivedSha256, purpose, tool, parameters, metadata }) => ({
    sourceSha256,
    derivedSha256,
    purpose,
    tool,
    parameters,
    metadata,
  }));
}

/**
 * Computes the exact `contentFingerprint` defined by `rednote-steward/src/lib/package.mjs`.
 */
export function computeRednoteFingerprint({
  kind = 'publish',
  account,
  sourceNoteId = null,
  replacesNoteId = null,
  title,
  body,
  topics = [],
  images = [],
  video = null,
  cover = null,
  subtitle = null,
  mediaLineage = [],
  declarations = {},
  seriesId = null,
  episode = null,
  contentType = null,
}) {
  const payload = {
    platform: 'xiaohongshu',
    kind,
    account,
    sourceNoteId: sourceNoteId || null,
    replacesNoteId: replacesNoteId || null,
    title,
    body,
    topics,
    images: images.map((item) => item.sha256),
    video: video?.sha256 ?? null,
    cover: cover?.sha256 ?? null,
    subtitle: subtitle?.sha256 ?? null,
  };
  if (mediaLineage?.length) {
    payload.mediaLineage = lineageFingerprint(mediaLineage);
  }
  if (declarations && Object.keys(declarations).length) {
    payload.declarations = declarations;
  }
  if (seriesId || episode != null || contentType) {
    payload.organization = {
      seriesId: seriesId || null,
      episode: episode ?? null,
      contentType: contentType || null,
    };
  }
  return sha256Hex(JSON.stringify(payload));
}

function requireString(value, label, { required = true, max = 0 } = {}) {
  if (value != null && typeof value !== 'string') {
    throw new Error(`${label} must be a string`);
  }
  const trimmed = String(value ?? '').trim();
  if (required && !trimmed) {
    throw new Error(`${label} is required`);
  }
  if (max > 0 && unicodeLength(trimmed) > max) {
    throw new Error(`${label} exceeds ${max} characters`);
  }
  return trimmed;
}

function validateNoteId(value, label) {
  const cleaned = requireString(value, label);
  if (!NOTE_ID_RE.test(cleaned)) {
    throw new Error(`${label} must be a 24-character hexadecimal note ID`);
  }
  return cleaned.toLowerCase();
}

function safeAssetStem(name, fallback) {
  const cleaned = String(name ?? '')
    .normalize('NFC')
    .replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

async function atomicWriteJson(filePath, payload) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  atomicWriteBytesSync(filePath, Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8'));
}

/**
 * Validate a `post.json` bundle directory or manifest file against `rednote-steward`'s exact schema rules.
 */
export async function inspectRednotePostBundle(inputPath) {
  const resolved = path.resolve(inputPath);
  const stat = await fsp.stat(resolved);
  const manifestPath = stat.isDirectory() ? path.join(resolved, 'post.json') : resolved;
  const packageDir = path.dirname(manifestPath);
  const raw = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Package must be a JSON object');
  }
  if (raw.schemaVersion != null && raw.schemaVersion !== 1) {
    throw new Error('Unsupported schemaVersion');
  }
  if ((raw.platform ?? 'xiaohongshu') !== 'xiaohongshu') {
    throw new Error('Unsupported platform');
  }

  const kind = raw.kind ?? 'publish';
  if (!['publish', 'edit'].includes(kind)) {
    throw new Error('kind must be publish or edit');
  }
  const account = requireString(raw.account, 'account');
  if (!ACCOUNT_RE.test(account)) {
    throw new Error('account must be an alias using letters, numbers, _ or -');
  }
  const title = requireString(raw.title, 'title', { max: 20 });
  const body = requireString(raw.body, 'body', { required: kind === 'publish', max: 1000 }).replace(/\r\n?/g, '\n');

  if (!Array.isArray(raw.topics)) {
    throw new Error('topics must be an array of platform topic names');
  }
  const topics = [...new Set(raw.topics.map((item) => requireString(item, 'topic').replace(/^#/, '')))];
  if (topics.length > 10 || topics.some((t) => !t || t.includes(','))) {
    throw new Error('topics supports at most 10 names without commas');
  }

  const sourceNoteId = kind === 'edit' ? validateNoteId(raw.sourceNoteId ?? raw.id, 'sourceNoteId') : null;
  const replacesNoteId = raw.replacesNoteId ? validateNoteId(raw.replacesNoteId, 'replacesNoteId') : null;
  const seriesId = raw.seriesId == null ? null : requireString(raw.seriesId, 'seriesId');
  if (seriesId && !SERIES_ID_RE.test(seriesId)) {
    throw new Error('seriesId must use letters, numbers, _ or -');
  }
  const episode = raw.episode == null
    ? null
    : (Number.isInteger(raw.episode) && raw.episode >= 0 ? raw.episode : requireString(raw.episode, 'episode'));
  const contentType = raw.contentType == null ? null : requireString(raw.contentType, 'contentType', { max: 80 });

  const declarations = {};
  if (raw.declarations != null) {
    if (!raw.declarations || typeof raw.declarations !== 'object' || Array.isArray(raw.declarations)) {
      throw new Error('declarations must be an object');
    }
    for (const [k, v] of Object.entries(raw.declarations)) {
      if (!['original', 'aiGenerated'].includes(k) || typeof v !== 'boolean') {
        throw new Error('declarations supports boolean original and aiGenerated fields');
      }
      declarations[k] = v;
    }
  }

  if (!Array.isArray(raw.images) || (kind === 'publish' && raw.images.length === 0)) {
    throw new Error('publish packages require at least one image');
  }
  if (raw.images.length > 18) {
    throw new Error('images supports at most 18 entries');
  }

  const images = [];
  for (const [idx, relImg] of raw.images.entries()) {
    const imgPath = path.resolve(packageDir, requireString(relImg, 'image'));
    const imgStat = await fsp.stat(imgPath);
    if (!imgStat.isFile() || imgStat.size === 0) {
      throw new Error(`image must be a nonempty file: ${imgPath}`);
    }
    const ext = path.extname(imgPath).toLowerCase();
    const bytes = await fsp.readFile(imgPath);
    const fmt = detectImageFormat(bytes.subarray(0, 16));
    if (!fmt || !ALLOWED_IMAGE_EXTS.has(ext)) {
      throw new Error(`image must contain JPEG, PNG or WebP bytes: ${imgPath}`);
    }
    images.push({
      order: idx + 1,
      path: imgPath,
      name: path.basename(imgPath),
      bytes: imgStat.size,
      format: fmt,
      sha256: sha256Hex(bytes),
    });
  }

  let mediaLineage = [];
  if (raw.mediaLineage != null) {
    let entries = raw.mediaLineage;
    let sidecarPath = null;
    if (typeof entries === 'string') {
      sidecarPath = path.resolve(packageDir, entries);
      const sidecarDoc = JSON.parse(await fsp.readFile(sidecarPath, 'utf8'));
      if (!Array.isArray(sidecarDoc)) {
        if (!sidecarDoc || sidecarDoc.schemaVersion !== 1 || !Array.isArray(sidecarDoc.entries)) {
          throw new Error('Unsupported mediaLineage sidecar');
        }
        entries = sidecarDoc.entries;
      } else {
        entries = sidecarDoc;
      }
    } else if (!Array.isArray(entries)) {
      if (entries.schemaVersion !== 1 || !Array.isArray(entries.entries)) {
        throw new Error('Unsupported mediaLineage object');
      }
      entries = entries.entries;
    }

    const mediaByPath = new Map(images.map((img) => [img.path, img]));
    const seen = new Set();
    for (const entry of entries) {
      const source = path.resolve(packageDir, requireString(entry.source ?? entry.sourcePath, 'lineage source'));
      const derived = path.resolve(packageDir, requireString(entry.derived ?? entry.output ?? entry.derivedPath, 'lineage derived'));
      const srcStat = await fsp.stat(source);
      const dstStat = await fsp.stat(derived);
      if (!srcStat.isFile() || !srcStat.size || !dstStat.isFile() || !dstStat.size) {
        throw new Error('Lineage source and derived files must be nonempty');
      }
      const purpose = String(entry.purpose ?? 'original').trim();
      if (!purpose || purpose.length > 80) {
        throw new Error('Lineage purpose must be 1..80 chars');
      }
      if (source === derived && purpose !== 'original') {
        throw new Error('A transformed derivative must preserve its original at a separate path');
      }
      const sourceSha256 = await hashFileSha256(source);
      const derivedSha256 = mediaByPath.get(derived)?.sha256 ?? await hashFileSha256(derived);
      const key = `${sourceSha256}:${derivedSha256}:${purpose}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mediaLineage.push({
        source,
        derived,
        sourceSha256,
        derivedSha256,
        purpose,
        tool: entry.tool == null ? null : String(entry.tool),
        parameters: entry.parameters ?? {},
        metadata: entry.metadata ?? {},
        sourceBytes: srcStat.size,
        derivedBytes: dstStat.size,
        selectedForUpload: mediaByPath.has(derived),
        ...(sidecarPath ? { sidecarPath } : {}),
      });
    }

    const reachesUpload = (file, visited = new Set()) => {
      if (mediaByPath.has(file)) return true;
      if (visited.has(file)) return false;
      visited.add(file);
      return mediaLineage
        .filter((e) => e.source === file && e.derived !== file)
        .some((e) => reachesUpload(e.derived, new Set(visited)));
    };
    if (mediaLineage.some((e) => !reachesUpload(e.derived))) {
      throw new Error('Every lineage derivative must lead to media selected for upload');
    }
  }

  const warnings = [];
  if (/(^|\s)#\S+/.test(body)) {
    warnings.push('Plain hashtags in the body do not create native topic associations.');
  }

  const result = {
    schemaVersion: 1,
    manifestPath,
    packageDir,
    platform: 'xiaohongshu',
    kind,
    account,
    sourceNoteId,
    replacesNoteId,
    title,
    body,
    topics,
    images,
    imageCount: images.length,
    video: null,
    cover: null,
    subtitle: null,
    mediaType: 'image',
    seriesId,
    episode,
    contentType,
    declarations,
    mediaLineage,
    publishAt: raw.publishAt ? new Date(raw.publishAt).toISOString() : null,
    notes: requireString(raw.notes, 'notes', { required: false }),
    warnings,
  };
  return {
    ...result,
    fingerprint: computeRednoteFingerprint(result),
  };
}

/**
 * Materialize a complete `rednote-steward` `post.json` + `media-lineage.json` package directory from SlideForge outputs.
 */
export async function buildRednotePostBundle(options = {}) {
  const bundleDir = path.resolve(requireString(options.bundleDir ?? options.outputDir, 'bundleDir'));
  const kind = options.kind ?? 'publish';
  const account = requireString(options.account, 'account');
  if (!ACCOUNT_RE.test(account)) {
    throw new Error('account must be an alias using letters, numbers, _ or -');
  }
  const title = requireString(options.title, 'title', { max: 20 });

  const stripInlineHashtags = options.stripInlineHashtags !== false;
  const rawTopics = Array.isArray(options.topics) ? options.topics : [];
  const extracted = stripInlineHashtags
    ? extractAndCleanHashtags(options.body, rawTopics)
    : {
        body: String(options.body ?? '').replace(/\r\n?/g, '\n').trim(),
        topics: [...new Set(rawTopics.map((t) => requireString(t, 'topic').replace(/^#/, '')))],
      };

  const body = requireString(extracted.body, 'body', { required: kind === 'publish', max: 1000 });
  const topics = extracted.topics;
  if (topics.length > 10 || topics.some((t) => !t || t.includes(','))) {
    throw new Error('topics supports at most 10 names without commas');
  }

  const inputImages = Array.isArray(options.images) ? options.images : [];
  if (kind === 'publish' && inputImages.length === 0) {
    throw new Error('images requires at least 1 slide/card image for publish');
  }
  if (inputImages.length > 18) {
    throw new Error('images supports at most 18 entries');
  }

  await fsp.mkdir(bundleDir, { recursive: true });
  const lockPath = path.join(bundleDir, '.rednote-bundle.lock');

  return await withExclusiveLockFile(lockPath, async () => {
    const receiptPath = path.join(bundleDir, 'slideforge-handoff-receipt.json');
    const forceRebuild = Boolean(options.force || options.reset);
    if (fs.existsSync(receiptPath) && !forceRebuild) {
      let existingReceipt = null;
      try {
        existingReceipt = JSON.parse(await fsp.readFile(receiptPath, 'utf8'));
      } catch {
        existingReceipt = null;
      }
      if (
        existingReceipt
        && (existingReceipt.status === 'enqueued_in_rednote_steward' || existingReceipt.status === 'handoff_in_progress')
      ) {
        throw new Error(
          `TERMINAL_STATE_CONFLICT: bundle at ${bundleDir} is already ${existingReceipt.status}; pass force: true to rebuild`,
        );
      }
    }

    const provenanceDir = path.join(bundleDir, 'sources');
    const activeSourceNames = new Set();

    // Optional shared HTML or deck source artifact for lineage provenance
    let stagedDeckSourceRel = null;
    if (typeof options.sourceHtmlPath === 'string' && options.sourceHtmlPath.trim()) {
      const srcHtmlAbs = path.resolve(options.sourceHtmlPath.trim());
      const srcStat = await fsp.stat(srcHtmlAbs);
      if (!srcStat.isFile() || srcStat.size === 0) {
        throw new Error(`sourceHtmlPath must be a nonempty file: ${srcHtmlAbs}`);
      }
      const srcHtmlBytes = await fsp.readFile(srcHtmlAbs);
      const srcHtmlSha = sha256Hex(srcHtmlBytes);
      if (typeof options.sourceExpectedSha256 === 'string' && options.sourceExpectedSha256.trim()) {
        const expectedSrcSha = options.sourceExpectedSha256.trim().toLowerCase();
        if (srcHtmlSha !== expectedSrcSha) {
          throw new Error(
            `SOURCE_CAS_CONFLICT: sourceHtmlPath sha256 ${srcHtmlSha} does not match expected ${expectedSrcSha}`,
          );
        }
      }
      await fsp.mkdir(provenanceDir, { recursive: true });
      const stagedName = `source-${safeAssetStem(path.basename(srcHtmlAbs, path.extname(srcHtmlAbs)), 'deck')}${path.extname(srcHtmlAbs) || '.html'}`;
      const stagedAbs = path.join(provenanceDir, stagedName);
      if (srcHtmlAbs !== stagedAbs) {
        atomicWriteBytesSync(stagedAbs, srcHtmlBytes);
      }
      activeSourceNames.add(stagedName);
      stagedDeckSourceRel = path.posix.join('sources', stagedName);
    }

    const stagedImageNames = [];
    const lineageEntries = [];

    for (let i = 0; i < inputImages.length; i += 1) {
      const entry = typeof inputImages[i] === 'string' ? { path: inputImages[i] } : inputImages[i];
      const srcImgAbs = path.resolve(requireString(entry?.path, `images[${i}]`));
      const imgBytes = await fsp.readFile(srcImgAbs);
      if (imgBytes.length === 0) {
        throw new Error(`images[${i}] is empty: ${srcImgAbs}`);
      }
      const fmt = detectImageFormat(imgBytes.subarray(0, 16));
      const origExt = path.extname(srcImgAbs).toLowerCase();
      const canonicalExt = ALLOWED_IMAGE_EXTS.has(origExt)
        ? origExt
        : (fmt === 'png' ? '.png' : fmt === 'jpeg' ? '.jpg' : fmt === 'webp' ? '.webp' : '');
      if (!fmt || !canonicalExt) {
        throw new Error(`images[${i}] must contain valid PNG, JPEG or WebP bytes: ${srcImgAbs}`);
      }

      const stem = safeAssetStem(path.basename(srcImgAbs, path.extname(srcImgAbs)), `card-${String(i + 1).padStart(2, '0')}`);
      const stagedName = `${String(i + 1).padStart(2, '0')}-${stem}${canonicalExt}`;
      const stagedAbs = path.join(bundleDir, stagedName);
      if (srcImgAbs !== stagedAbs) {
        atomicWriteBytesSync(stagedAbs, imgBytes);
      }
      const readbackSha = await hashFileSha256(stagedAbs);
      const expectedSha = sha256Hex(imgBytes);
      if (readbackSha !== expectedSha) {
        throw new Error(`SHA-256 readback mismatch when staging ${stagedName}`);
      }
      stagedImageNames.push(stagedName);

      let itemSourceRel = null;
      let itemPurpose = 'original';
      if (typeof entry?.sourcePath === 'string' && entry.sourcePath.trim()) {
        const itemSrcAbs = path.resolve(entry.sourcePath.trim());
        const itemSrcBytes = await fsp.readFile(itemSrcAbs);
        await fsp.mkdir(provenanceDir, { recursive: true });
        const srcBase = `${String(i + 1).padStart(2, '0')}-origin-${path.basename(itemSrcAbs)}`;
        const copiedSrcAbs = path.join(provenanceDir, srcBase);
        if (itemSrcAbs !== copiedSrcAbs && itemSrcAbs !== stagedAbs) {
          atomicWriteBytesSync(copiedSrcAbs, itemSrcBytes);
          activeSourceNames.add(srcBase);
          itemSourceRel = path.posix.join('sources', srcBase);
          itemPurpose = String(entry.purpose ?? 'slide-render').trim();
        }
      } else if (stagedDeckSourceRel) {
        itemSourceRel = stagedDeckSourceRel;
        itemPurpose = String(entry?.purpose ?? 'html-slide-render').trim();
      }

      if (itemSourceRel) {
        const sourceSha = await hashFileSha256(path.join(bundleDir, itemSourceRel));
        lineageEntries.push({
          source: itemSourceRel,
          derived: stagedName,
          sourceSha256: sourceSha,
          derivedSha256: expectedSha,
          purpose: itemPurpose,
          tool: 'opl-slideforge',
          parameters: {
            order: i + 1,
            ...(options.projectId ? { project_id: String(options.projectId) } : {}),
          },
        });
      } else {
        lineageEntries.push({
          source: stagedName,
          derived: stagedName,
          sourceSha256: expectedSha,
          derivedSha256: expectedSha,
          purpose: 'original',
          tool: 'opl-slideforge',
          parameters: { order: i + 1 },
        });
      }
    }

    // Prune stale image artifacts & stale provenance sources from prior builds in the same bundleDir
    const activeImageSet = new Set(stagedImageNames);
    for (const dirent of await fsp.readdir(bundleDir, { withFileTypes: true })) {
      if (!dirent.isFile()) continue;
      const ext = path.extname(dirent.name).toLowerCase();
      if (ALLOWED_IMAGE_EXTS.has(ext) && !activeImageSet.has(dirent.name)) {
        await fsp.unlink(path.join(bundleDir, dirent.name));
      }
    }
    if (fs.existsSync(provenanceDir)) {
      for (const dirent of await fsp.readdir(provenanceDir, { withFileTypes: true })) {
        if (dirent.isFile() && !activeSourceNames.has(dirent.name)) {
          await fsp.unlink(path.join(provenanceDir, dirent.name));
        }
      }
    }

    const lineagePath = path.join(bundleDir, 'media-lineage.json');
    await atomicWriteJson(lineagePath, {
      schemaVersion: 1,
      entries: lineageEntries,
    });

    const postManifest = {
      schemaVersion: 1,
      platform: 'xiaohongshu',
      account,
      kind,
      title,
      body,
      topics,
      images: stagedImageNames,
      mediaLineage: 'media-lineage.json',
    };
    if (kind === 'edit' && options.sourceNoteId) {
      postManifest.sourceNoteId = validateNoteId(options.sourceNoteId, 'sourceNoteId');
    }
    if (options.replacesNoteId) {
      postManifest.replacesNoteId = validateNoteId(options.replacesNoteId, 'replacesNoteId');
    }
    if (options.seriesId != null && String(options.seriesId).trim()) {
      postManifest.seriesId = requireString(options.seriesId, 'seriesId');
    }
    if (options.episode != null) {
      postManifest.episode = options.episode;
    }
    if (options.contentType != null && String(options.contentType).trim()) {
      postManifest.contentType = requireString(options.contentType, 'contentType', { max: 80 });
    } else {
      postManifest.contentType = 'slideforge-visual-note';
    }
    if (options.declarations && typeof options.declarations === 'object') {
      postManifest.declarations = options.declarations;
    }
    if (options.publishAt) {
      postManifest.publishAt = new Date(options.publishAt).toISOString();
    }
    if (options.notes) {
      postManifest.notes = String(options.notes).trim();
    }

    const manifestPath = path.join(bundleDir, 'post.json');
    await atomicWriteJson(manifestPath, postManifest);

    // Run full structural + SHA-256 readback inspection before issuing receipt
    const inspected = await inspectRednotePostBundle(bundleDir);
    const receipt = {
      surface_kind: REDNOTE_HANDOFF_SCHEMA,
      status: 'bundle_ready',
      created_at: new Date().toISOString(),
      bundle_dir: bundleDir,
      manifest_path: manifestPath,
      lineage_path: lineagePath,
      fingerprint: inspected.fingerprint,
      account: inspected.account,
      kind: inspected.kind,
      title: inspected.title,
      image_count: inspected.imageCount,
      images: inspected.images.map((img) => ({
        order: img.order,
        name: img.name,
        format: img.format,
        bytes: img.bytes,
        sha256: img.sha256,
      })),
      warnings: inspected.warnings,
      handoff_target: 'rednote-steward',
      handoff_cli: ['xhs-ops', 'prepare', bundleDir],
    };
    await atomicWriteJson(receiptPath, receipt);
    return { inspected, receipt, receiptPath };
  });
}

export function resolveXhsOpsCommand(explicitBin) {
  const candidates = [
    explicitBin,
    process.env.OPL_XHS_OPS_BIN,
    path.join(os.homedir(), '.local', 'bin', 'xhs-ops'),
    '/opt/homebrew/bin/xhs-ops',
    '/usr/local/bin/xhs-ops',
  ].filter(Boolean);

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return { command: cand, args: [] };
    }
  }
  const siblingCli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../app/rednote-steward/src/cli.mjs');
  if (fs.existsSync(siblingCli)) {
    return { command: process.execPath, args: [siblingCli] };
  }
  return null;
}

/**
 * Validate and optionally enqueue (`enqueue: true`) a materialized `post.json` bundle in `rednote-steward`.
 */
export async function handoffToRednoteSteward(
  bundleDir,
  { enqueue = false, force = false, reset = false, xhsOpsBin, runner = spawnSync } = {},
) {
  const inspected = await inspectRednotePostBundle(bundleDir);
  const lockPath = path.join(inspected.packageDir, '.rednote-bundle.lock');

  return await withExclusiveLockFile(lockPath, async () => {
    const receiptPath = path.join(inspected.packageDir, 'slideforge-handoff-receipt.json');
    const baseReceipt = fs.existsSync(receiptPath)
      ? JSON.parse(await fsp.readFile(receiptPath, 'utf8'))
      : {
          surface_kind: REDNOTE_HANDOFF_SCHEMA,
          status: 'bundle_ready',
          bundle_dir: inspected.packageDir,
          manifest_path: inspected.manifestPath,
          fingerprint: inspected.fingerprint,
        };

    if (!enqueue) {
      return {
        ok: true,
        enqueued: false,
        fingerprint: inspected.fingerprint,
        manifest_path: inspected.manifestPath,
        bundle_dir: inspected.packageDir,
        warnings: inspected.warnings,
        next_command: `xhs-ops prepare ${inspected.packageDir}`,
      };
    }

    if (baseReceipt.status === 'enqueued_in_rednote_steward' && !force && !reset) {
      throw new Error(
        `TERMINAL_STATE_CONFLICT: bundle at ${inspected.packageDir} is already enqueued_in_rednote_steward; pass force: true to re-enqueue`,
      );
    }

    const resolved = resolveXhsOpsCommand(xhsOpsBin);
    if (!resolved) {
      throw new Error('rednote-steward CLI (xhs-ops) is not installed on this host; bundle is ready on disk for manual xhs-ops prepare.');
    }

    const handoffStartedAt = new Date().toISOString();
    await atomicWriteJson(receiptPath, {
      ...baseReceipt,
      fingerprint: inspected.fingerprint,
      status: 'handoff_in_progress',
      handoff_started_at: handoffStartedAt,
    });

    const subcommand = 'prepare';
    let proc;
    try {
      proc = runner(resolved.command, [...resolved.args, subcommand, inspected.packageDir, '--json'], {
        encoding: 'utf8',
        timeout: 30000,
      });
    } catch (runnerError) {
      await atomicWriteJson(receiptPath, {
        ...baseReceipt,
        fingerprint: inspected.fingerprint,
        status: 'handoff_failed',
        handoff_started_at: handoffStartedAt,
        failed_at: new Date().toISOString(),
        last_error: String(runnerError?.message ?? runnerError),
      });
      throw runnerError;
    }

    if (proc.status !== 0) {
      const errText = (proc.stderr || proc.stdout || 'xhs-ops prepare failed').trim().split('\n')[0];
      await atomicWriteJson(receiptPath, {
        ...baseReceipt,
        fingerprint: inspected.fingerprint,
        status: 'handoff_failed',
        handoff_started_at: handoffStartedAt,
        failed_at: new Date().toISOString(),
        last_error: errText,
      });
      throw new Error(`rednote-steward prepare rejected bundle: ${errText}`);
    }

    let queueResult = {};
    try {
      queueResult = JSON.parse(proc.stdout);
    } catch {
      queueResult = { raw_output: String(proc.stdout ?? '').trim() };
    }

    const updatedReceipt = {
      ...baseReceipt,
      fingerprint: inspected.fingerprint,
      status: 'enqueued_in_rednote_steward',
      handoff_started_at: handoffStartedAt,
      enqueued_at: new Date().toISOString(),
      last_error: null,
      rednote_steward_task: queueResult,
    };
    await atomicWriteJson(receiptPath, updatedReceipt);
    return {
      ok: true,
      enqueued: true,
      fingerprint: inspected.fingerprint,
      manifest_path: inspected.manifestPath,
      bundle_dir: inspected.packageDir,
      rednote_steward_task: queueResult,
    };
  });
}

function parseCliArgs(argv) {
  const args = { images: [], topics: [], enqueue: false, json: false, force: false };
  let idx = 0;
  if (argv[0] && !argv[0].startsWith('--')) {
    args.mode = argv[0];
    idx = 1;
  } else {
    args.mode = 'build';
  }
  while (idx < argv.length) {
    const tok = argv[idx];
    if (tok === '--enqueue') {
      args.enqueue = true;
      idx += 1;
    } else if (tok === '--force') {
      args.force = true;
      idx += 1;
    } else if (tok === '--json') {
      args.json = true;
      idx += 1;
    } else if (tok === '--keep-hashtags') {
      args.stripInlineHashtags = false;
      idx += 1;
    } else if (tok === '--image') {
      args.images.push(argv[idx + 1]);
      idx += 2;
    } else if (tok === '--topic') {
      args.topics.push(argv[idx + 1]);
      idx += 2;
    } else if (tok.startsWith('--') && idx + 1 < argv.length) {
      const key = tok.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      args[key] = argv[idx + 1];
      idx += 2;
    } else {
      args.positional = tok;
      idx += 1;
    }
  }
  return args;
}

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.mode === 'inspect' || parsed.mode === 'validate') {
    const target = parsed.bundleDir ?? parsed.positional;
    const result = await inspectRednotePostBundle(target);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  let options = parsed;
  if (parsed.spec) {
    const specJson = JSON.parse(await fsp.readFile(path.resolve(parsed.spec), 'utf8'));
    options = { ...specJson, ...parsed, images: parsed.images.length ? parsed.images : specJson.images, topics: parsed.topics.length ? parsed.topics : specJson.topics };
  }
  if (options.episode != null && /^\d+$/.test(String(options.episode))) {
    options.episode = Number(options.episode);
  }

  const { receipt } = await buildRednotePostBundle(options);
  const handoff = await handoffToRednoteSteward(receipt.bundle_dir, {
    enqueue: Boolean(options.enqueue),
    force: Boolean(options.force),
    xhsOpsBin: options.xhsOpsBin,
  });
  process.stdout.write(`${JSON.stringify({ receipt, handoff }, null, 2)}\n`);
}

const isMain = import.meta.main
  ?? (Boolean(process.argv[1]) && fs.existsSync(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)));

if (isMain) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ ok: false, error: error.message })}\n`);
    process.exitCode = 1;
  });
}
