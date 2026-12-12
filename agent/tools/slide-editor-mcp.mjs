#!/usr/bin/env node
/**
 * Zero-dependency MCP App stdio server (`rca-slide-editor`) for OPL SlideForge.
 *
 * Exposes:
 * - UI Resource `ui://rca/slide-editor.html` (`text/html;profile=mcp-app`)
 * - Tools:
 *   - `open_slide_editor`: launches the embedded Slide Fine-Tuning MCP App in `opl-studio`
 *   - `slide_editor_list_files`: enumerates editable `.html` slides and rendered `.png/.jpg/.webp` cards
 *   - `slide_editor_load`: reads an authorized `.html` presentation/card from the workspace
 *   - `slide_editor_save`: atomically writes sanitized, user-fine-tuned `.html` + SHA-256 edit receipt
 *   - `slide_editor_inspect_office`: probes `.pptx`/`.docx` structure & layout issues via `officecli`
 *   - `rednote_export_post_bundle`: packages accepted visuals into a `rednote-steward` `post.json` bundle
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  atomicWriteBytesSync,
  buildRednotePostBundle,
  handoffToRednoteSteward,
  sha256Hex,
  withExclusiveLockFile,
} from './rednote-post-bundle.mjs';

export const SLIDE_EDITOR_URI = 'ui://rca/slide-editor.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';
const SERVER_INFO = { name: 'rca-slide-editor', version: '0.3.19' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const EDITOR_HTML_PATH = path.join(REPO_ROOT, 'apps', 'slide-editor', 'slide-editor.html');

const inProcessDirQueues = new Map();

async function withDirectorySaveLock(dirPath, fn) {
  const key = path.resolve(dirPath);
  const previous = inProcessDirQueues.get(key) ?? Promise.resolve();
  let releaseNext;
  const current = new Promise((resolve) => {
    releaseNext = resolve;
  });
  const chained = previous.then(() => current, () => current);
  inProcessDirQueues.set(key, chained);

  await previous.catch(() => {});
  try {
    const lockPath = path.join(key, '.slide-edit.lock');
    return await withExclusiveLockFile(lockPath, fn);
  } finally {
    releaseNext();
    if (inProcessDirQueues.get(key) === chained) {
      inProcessDirQueues.delete(key);
    }
  }
}

export function extractSlideDigests(html) {
  const source = String(html ?? '');
  const sectionMatches = [...source.matchAll(/<section\b[^>]*>[\s\S]*?<\/section>/gi)];
  const blocks = sectionMatches.length > 0
    ? sectionMatches.map((m) => m[0])
    : [...source.matchAll(/<div\b[^>]*class=["'][^"']*\bslide\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi)].map((m) => m[0]);

  if (blocks.length === 0) {
    return [
      {
        index: 1,
        slide_id: 'slide-1',
        sha256: sha256Hex(Buffer.from(source, 'utf8')),
      },
    ];
  }

  return blocks.map((block, idx) => {
    const idMatch = block.match(/\b(?:data-slide-id|id)=["']([^"']+)["']/i);
    return {
      index: idx + 1,
      slide_id: idMatch ? idMatch[1] : `slide-${idx + 1}`,
      sha256: sha256Hex(Buffer.from(block, 'utf8')),
    };
  });
}

function hasTraversalSegment(rawPath) {
  return String(rawPath).split(/[\\/]+/).includes('..');
}

function isWithinDirectory(rootDir, targetPath) {
  const rel = path.relative(rootDir, targetPath);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function resolveAuthorizedWorkspaceRoot(explicitWorkspace, env = process.env) {
  const envBoundary = typeof env.OPL_PROFILE_WORKSPACE === 'string' ? env.OPL_PROFILE_WORKSPACE.trim() : '';
  const fallbackWs = typeof env.OPL_SLIDEFORGE_WORKSPACE === 'string' && env.OPL_SLIDEFORGE_WORKSPACE.trim()
    ? env.OPL_SLIDEFORGE_WORKSPACE.trim()
    : (envBoundary || process.cwd());

  const candidateRaw = typeof explicitWorkspace === 'string' && explicitWorkspace.trim()
    ? explicitWorkspace.trim()
    : fallbackWs;

  if (!path.isAbsolute(candidateRaw) || hasTraversalSegment(candidateRaw) || candidateRaw.includes('\0')) {
    throw new Error('workspace_root must be an absolute path without traversal segments.');
  }
  if (!fs.existsSync(candidateRaw)) {
    throw new Error('Configured workspace_root does not exist.');
  }
  const realCandidate = fs.realpathSync(candidateRaw);
  if (!fs.statSync(realCandidate).isDirectory()) {
    throw new Error('Configured workspace_root is not a directory.');
  }
  if (envBoundary) {
    if (!path.isAbsolute(envBoundary) || hasTraversalSegment(envBoundary) || !fs.existsSync(envBoundary)) {
      throw new Error('OPL_PROFILE_WORKSPACE boundary is invalid.');
    }
    const realBoundary = fs.realpathSync(envBoundary);
    if (!isWithinDirectory(realBoundary, realCandidate)) {
      throw new Error('workspace_root resolves outside the allowed OPL_PROFILE_WORKSPACE boundary.');
    }
  }
  return realCandidate;
}

export function resolveContainedFilePath(workspaceRoot, requestedPath, { mustExist = true, allowedExtensions = null } = {}) {
  if (typeof requestedPath !== 'string' || !requestedPath.trim() || requestedPath.includes('\0')) {
    throw new Error('File path is required.');
  }
  const trimmed = requestedPath.trim();
  if (hasTraversalSegment(trimmed)) {
    throw new Error('Path traversal segments are forbidden.');
  }
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(workspaceRoot, trimmed);
  if (!isWithinDirectory(workspaceRoot, candidate)) {
    throw new Error('Target path escapes authorized workspace_root.');
  }
  if (allowedExtensions) {
    const ext = path.extname(candidate).toLowerCase();
    if (!allowedExtensions.has(ext)) {
      throw new Error(`Unsupported file extension '${ext || '(none)'}'.`);
    }
  }
  if (mustExist) {
    if (!fs.existsSync(candidate)) {
      throw new Error(`File does not exist: ${ path.relative(workspaceRoot, candidate) }`);
    }
    const realFile = fs.realpathSync(candidate);
    if (!isWithinDirectory(workspaceRoot, realFile) || !fs.statSync(realFile).isFile()) {
      throw new Error('Resolved file escapes authorized workspace_root or is not a regular file.');
    }
    return realFile;
  }

  // For new writes, ensure the nearest existing ancestor resolves inside workspaceRoot (blocks symlink dir escapes).
  let parent = path.dirname(candidate);
  while (!fs.existsSync(parent)) {
    const nextParent = path.dirname(parent);
    if (nextParent === parent) break;
    parent = nextParent;
  }
  const realParent = fs.realpathSync(parent);
  if (!isWithinDirectory(workspaceRoot, realParent)) {
    throw new Error('Target parent directory escapes authorized workspace_root via symlink.');
  }
  if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) {
    throw new Error('Refusing to overwrite symbolic link target.');
  }
  return candidate;
}

async function scanWorkspaceAssets(workspaceRoot, maxDepth = 4) {
  const htmlFiles = [];
  const imageFiles = [];
  const ignored = new Set(['.git', 'node_modules', '.venv', '__pycache__', '.tsbuildinfo']);

  async function walk(currentDir, depth) {
    if (depth > maxDepth) return;
    let entries = [];
    try {
      entries = await fsp.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || ignored.has(entry.name)) continue;
      const fullPath = path.join(currentDir, entry.name);
      let realEntry;
      try {
        realEntry = await fsp.realpath(fullPath);
      } catch {
        continue;
      }
      if (!isWithinDirectory(workspaceRoot, realEntry)) continue;
      let stat;
      try {
        stat = await fsp.stat(realEntry);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        await walk(realEntry, depth + 1);
      } else if (stat.isFile()) {
        const rel = path.relative(workspaceRoot, realEntry).split(path.sep).join('/');
        const ext = path.extname(entry.name).toLowerCase();
        if (ext === '.html' || ext === '.htm') {
          htmlFiles.push(rel);
        } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
          imageFiles.push(rel);
        }
      }
    }
  }

  await walk(workspaceRoot, 0);
  htmlFiles.sort();
  imageFiles.sort();
  return { htmlFiles: htmlFiles.slice(0, 60), imageFiles: imageFiles.slice(0, 60) };
}

function runBoundedAsyncCommand(
  command,
  args,
  { timeoutMs = 30_000, killGraceMs = 1_000, maxOutputBytes = 256 * 1024, env = process.env } = {},
) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;
    let killTimer = null;
    let forceFinishTimer = null;
    const useProcessGroup = process.platform !== 'win32';

    const child = spawn(command, args, {
      env,
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const signalTree = (sig) => {
      if (useProcessGroup && child.pid > 0) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {}
      }
      try {
        child.kill(sig);
      } catch {}
    };

    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      if (forceFinishTimer) clearTimeout(forceFinishTimer);
      resolve({ status, stdout, stderr, timedOut });
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      signalTree('SIGTERM');
      killTimer = setTimeout(() => {
        signalTree('SIGKILL');
        child.stdout?.destroy();
        child.stderr?.destroy();
        forceFinishTimer = setTimeout(() => finish(124), 200);
        forceFinishTimer.unref?.();
      }, killGraceMs);
      killTimer.unref?.();
    }, timeoutMs);
    timeoutTimer.unref?.();

    child.stdout?.on('data', (chunk) => {
      if (stdoutBytes >= maxOutputBytes) return;
      const slice = chunk.subarray(0, maxOutputBytes - stdoutBytes);
      stdoutBytes += slice.length;
      stdout += slice.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      if (stderrBytes >= maxOutputBytes) return;
      const slice = chunk.subarray(0, maxOutputBytes - stderrBytes);
      stderrBytes += slice.length;
      stderr += slice.toString('utf8');
    });
    child.once('error', (err) => {
      stderr += err?.message ?? String(err);
      finish(null);
    });
    child.once('close', (code) => {
      finish(timedOut ? 124 : code);
    });
  });
}

function resolveOfficeCliBinary(env = process.env) {
  if (Object.hasOwn(env, 'OPL_OFFICECLI_BIN')) {
    const explicit = String(env.OPL_OFFICECLI_BIN ?? '').trim();
    return explicit && fs.existsSync(explicit) ? explicit : null;
  }
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', 'officecli'),
    '/opt/homebrew/bin/officecli',
    '/usr/local/bin/officecli',
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

const TOOL_DEFINITIONS = [
  {
    name: 'open_slide_editor',
    title: 'OPL SlideForge · 幻灯片可视化微调器',
    description: '在 OPL Studio 内打开零依赖 HTML 幻灯片与小红书卡片微调画布，支持直接改字、换图、写回工作区及生成 rednote-steward 标准 post.json 制品包。',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_root: { type: 'string', description: '可选：工作区绝对路径' },
        html_path: { type: 'string', description: '可选：预加载的工作区 HTML 幻灯片路径' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
  {
    name: 'slide_editor_list_files',
    title: '列出工作区可微调幻灯片与配图',
    description: '扫描授权工作区内的 HTML 汇报页与 PNG/JPEG/WebP 导出卡片。',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_root: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
  {
    name: 'slide_editor_load',
    title: '读取 HTML 幻灯片源码',
    description: '读取工作区内指定的 HTML 幻灯片或小红书卡片页面内容。',
    inputSchema: {
      type: 'object',
      required: ['html_path'],
      properties: {
        workspace_root: { type: 'string' },
        html_path: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
  {
    name: 'slide_editor_save',
    title: '写回微调后的纯净 HTML 幻灯片',
    description: '将用户微调后已剥离编辑器脚本与临时属性的纯净 HTML 原子写回工作区，并生成 SHA-256 微调回执。',
    inputSchema: {
      type: 'object',
      required: ['html_path', 'html'],
      properties: {
        workspace_root: { type: 'string' },
        html_path: { type: 'string' },
        html: { type: 'string' },
        expected_sha256: {
          type: 'string',
          description: '可选：乐观并发控制基线 SHA-256；若磁盘现存 HTML 与该摘要不一致则拒绝覆盖',
        },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
  {
    name: 'slide_editor_inspect_office',
    title: '高保真 Office / PPTX 结构与版式预览核验',
    description: '调用本机 officecli 对导出的 PPTX / DOCX 成品进行结构文本与版式问题回读，配合 OPL Studio 文档预览侧栏使用。',
    inputSchema: {
      type: 'object',
      required: ['office_path'],
      properties: {
        workspace_root: { type: 'string' },
        office_path: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
  {
    name: 'rednote_export_post_bundle',
    title: '导出 rednote-steward 标准 post.json 制品包',
    description: '将已确认的小红书图片页、文案与溯源链打包为符合 rednote-steward 规范的 post.json + media-lineage.json 目录，可选直接入队待审。',
    inputSchema: {
      type: 'object',
      required: ['bundle_dir', 'account', 'title', 'body', 'images'],
      properties: {
        workspace_root: { type: 'string' },
        bundle_dir: { type: 'string' },
        account: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        topics: { type: 'array', items: { type: 'string' } },
        images: { type: 'array', items: { type: 'string' } },
        source_html_path: { type: 'string' },
        source_expected_sha256: { type: 'string' },
        series_id: { type: 'string' },
        episode: { type: 'integer' },
        content_type: { type: 'string' },
        enqueue: { type: 'boolean' },
        force: { type: 'boolean' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: SLIDE_EDITOR_URI, visibility: ['model', 'app'] } },
  },
];

function formatToolSuccess(structuredContent) {
  return {
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

function formatToolError(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    structuredContent: { error: message },
  };
}

export function createSlideEditorMcpDispatcher({ defaultWorkspaceRoot = null, env = process.env } = {}) {
  const effectiveEnv = defaultWorkspaceRoot
    ? { ...env, OPL_SLIDEFORGE_WORKSPACE: defaultWorkspaceRoot }
    : env;

  async function callTool(name, rawArgs = {}) {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    try {
      const wsRoot = resolveAuthorizedWorkspaceRoot(args.workspace_root, effectiveEnv);

      if (name === 'slide_editor_list_files' || name === 'open_slide_editor') {
        const { htmlFiles, imageFiles } = await scanWorkspaceAssets(wsRoot);
        const payload = {
          workspace_root: wsRoot,
          resource_uri: SLIDE_EDITOR_URI,
          html_files: htmlFiles,
          available_images: imageFiles,
        };
        if (typeof args.html_path === 'string' && args.html_path.trim()) {
          const fileAbs = resolveContainedFilePath(wsRoot, args.html_path, {
            mustExist: true,
            allowedExtensions: new Set(['.html', '.htm']),
          });
          const html = await fsp.readFile(fileAbs, 'utf8');
          payload.html_path = path.relative(wsRoot, fileAbs).split(path.sep).join('/');
          payload.html = html;
          payload.sha256 = sha256Hex(Buffer.from(html, 'utf8'));
          payload.bytes = Buffer.byteLength(html, 'utf8');
        }
        return formatToolSuccess(payload);
      }

      if (name === 'slide_editor_load') {
        const fileAbs = resolveContainedFilePath(wsRoot, args.html_path, {
          mustExist: true,
          allowedExtensions: new Set(['.html', '.htm']),
        });
        const html = await fsp.readFile(fileAbs, 'utf8');
        const rel = path.relative(wsRoot, fileAbs).split(path.sep).join('/');
        const { htmlFiles, imageFiles } = await scanWorkspaceAssets(wsRoot);
        return formatToolSuccess({
          workspace_root: wsRoot,
          html_path: rel,
          sha256: sha256Hex(Buffer.from(html, 'utf8')),
          bytes: Buffer.byteLength(html, 'utf8'),
          slides: extractSlideDigests(html),
          html,
          html_files: htmlFiles,
          available_images: imageFiles,
        });
      }

      if (name === 'slide_editor_save') {
        if (typeof args.html !== 'string' || !args.html.trim()) {
          throw new Error('html content must be a non-empty string.');
        }
        if (/<script\b/i.test(args.html)) {
          throw new Error('Refusing to save unsanitized <script> tags from slide editor.');
        }
        const targetAbs = resolveContainedFilePath(wsRoot, args.html_path, {
          mustExist: false,
          allowedExtensions: new Set(['.html', '.htm']),
        });
        const targetDir = path.dirname(targetAbs);
        await fsp.mkdir(targetDir, { recursive: true });

        return await withDirectorySaveLock(targetDir, async () => {
          const rel = path.relative(wsRoot, targetAbs).split(path.sep).join('/');
          if (fs.existsSync(targetAbs) && fs.lstatSync(targetAbs).isSymbolicLink()) {
            throw new Error('Refusing to overwrite symbolic link target.');
          }
          const currentSha = fs.existsSync(targetAbs)
            ? sha256Hex(fs.readFileSync(targetAbs))
            : null;

          if (typeof args.expected_sha256 === 'string' && args.expected_sha256.trim()) {
            const expectedBaseline = args.expected_sha256.trim().toLowerCase();
            if (currentSha !== expectedBaseline) {
              throw new Error(
                `CAS_CONFLICT: expected_sha256 ${expectedBaseline} does not match current ${currentSha ?? '(missing)'} for ${rel}`,
              );
            }
          }

          const bytes = Buffer.from(args.html, 'utf8');
          const expectedSha = sha256Hex(bytes);
          atomicWriteBytesSync(targetAbs, bytes);

          const readbackSha = sha256Hex(await fsp.readFile(targetAbs));
          if (readbackSha !== expectedSha) {
            throw new Error('SHA-256 readback verification failed after saving HTML.');
          }

          const receiptAbs = path.join(targetDir, '.slide-edit-receipt.json');
          let existingFiles = {};
          if (fs.existsSync(receiptAbs)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(receiptAbs, 'utf8'));
              if (parsed && typeof parsed === 'object') {
                if (parsed.files && typeof parsed.files === 'object' && !Array.isArray(parsed.files)) {
                  existingFiles = { ...parsed.files };
                } else if (typeof parsed.html_path === 'string' && typeof parsed.sha256 === 'string') {
                  existingFiles[parsed.html_path] = {
                    html_path: parsed.html_path,
                    sha256: parsed.sha256,
                    bytes: parsed.bytes ?? 0,
                    edited_at: parsed.edited_at ?? null,
                    revision: parsed.revision ?? 1,
                  };
                }
              }
            } catch {
              existingFiles = {};
            }
          }

          const prevEntry = existingFiles[rel];
          const nextRevision = (Number.isInteger(prevEntry?.revision) ? prevEntry.revision : 0) + 1;
          const nowIso = new Date().toISOString();
          const slides = extractSlideDigests(args.html);
          const fileEntry = {
            html_path: rel,
            sha256: readbackSha,
            previous_sha256: currentSha,
            revision: nextRevision,
            bytes: bytes.length,
            edited_at: nowIso,
            slides,
          };
          const mergedFiles = {
            ...existingFiles,
            [rel]: fileEntry,
          };

          const receipt = {
            surface_kind: 'opl_slideforge_html_edit_receipt.v1',
            edited_at: nowIso,
            html_path: rel,
            sha256: readbackSha,
            previous_sha256: currentSha,
            revision: nextRevision,
            bytes: bytes.length,
            slides,
            files: mergedFiles,
          };
          atomicWriteBytesSync(receiptAbs, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8'));

          return formatToolSuccess({
            ok: true,
            workspace_root: wsRoot,
            html_path: rel,
            sha256: readbackSha,
            previous_sha256: currentSha,
            revision: nextRevision,
            bytes: bytes.length,
            slides,
            receipt_path: path.relative(wsRoot, receiptAbs).split(path.sep).join('/'),
          });
        });
      }

      if (name === 'slide_editor_inspect_office') {
        const officeAbs = resolveContainedFilePath(wsRoot, args.office_path, {
          mustExist: true,
          allowedExtensions: new Set(['.pptx', '.docx', '.xlsx']),
        });
        const officeBin = resolveOfficeCliBinary(effectiveEnv);
        const rel = path.relative(wsRoot, officeAbs).split(path.sep).join('/');
        if (!officeBin) {
          return formatToolSuccess({
            available: false,
            office_path: rel,
            reason: 'officecli_not_installed',
          });
        }
        const timeoutMs = Number(effectiveEnv.OPL_OFFICECLI_TIMEOUT_MS) > 0
          ? Number(effectiveEnv.OPL_OFFICECLI_TIMEOUT_MS)
          : 30_000;
        const [textRun, issuesRun] = await Promise.all([
          runBoundedAsyncCommand(officeBin, ['view', officeAbs, 'text'], { timeoutMs, env: effectiveEnv }),
          runBoundedAsyncCommand(officeBin, ['view', officeAbs, 'issues'], { timeoutMs, env: effectiveEnv }),
        ]);
        return formatToolSuccess({
          available: true,
          office_path: rel,
          officecli_path: officeBin,
          text_ok: textRun.status === 0 && !textRun.timedOut,
          timed_out: Boolean(textRun.timedOut || issuesRun.timedOut),
          text_preview: String(textRun.stdout || '').trim().slice(0, 8000),
          issues_output: String(issuesRun.stdout || '').trim().slice(0, 4000),
        });
      }

      if (name === 'rednote_export_post_bundle') {
        const bundleTarget = resolveContainedFilePath(wsRoot, args.bundle_dir, { mustExist: false });
        const imageInputs = (Array.isArray(args.images) ? args.images : []).map((imgRel) =>
          resolveContainedFilePath(wsRoot, imgRel, {
            mustExist: true,
            allowedExtensions: new Set(['.png', '.jpg', '.jpeg', '.webp']),
          })
        );
        const sourceHtmlAbs = args.source_html_path
          ? resolveContainedFilePath(wsRoot, args.source_html_path, {
              mustExist: true,
              allowedExtensions: new Set(['.html', '.htm']),
            })
          : undefined;

        const { receipt } = await buildRednotePostBundle({
          bundleDir: bundleTarget,
          account: args.account,
          title: args.title,
          body: args.body,
          topics: args.topics,
          images: imageInputs,
          sourceHtmlPath: sourceHtmlAbs,
          sourceExpectedSha256: args.source_expected_sha256,
          seriesId: args.series_id,
          episode: args.episode,
          contentType: args.content_type,
          force: Boolean(args.force),
        });
        const handoff = await handoffToRednoteSteward(bundleTarget, {
          enqueue: Boolean(args.enqueue),
          force: Boolean(args.force),
        });
        return formatToolSuccess({
          ...handoff,
          bundle_rel_dir: path.relative(wsRoot, bundleTarget).split(path.sep).join('/'),
          image_count: receipt.image_count,
        });
      }

      return formatToolError(`Unknown tool '${name}'`);
    } catch (error) {
      return formatToolError(error.message);
    }
  }

  async function handleJsonRpc(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return null;
    }
    const { id, method, params } = message;
    if (id === undefined) {
      // Notification (e.g., notifications/initialized)
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2025-06-18',
            capabilities: {
              resources: {},
              tools: {},
            },
            serverInfo: SERVER_INFO,
            instructions: '使用 open_slide_editor 打开内嵌幻灯片可视化微调器（ui://rca/slide-editor.html）；使用 rednote_export_post_bundle 生成标准 post.json 制品包移交 rednote-steward。',
          },
        };
      }

      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }

      if (method === 'resources/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: [
              {
                uri: SLIDE_EDITOR_URI,
                name: 'slide-editor',
                title: 'OPL SlideForge · 幻灯片可视化微调器',
                description: '零依赖单文件 HTML 幻灯片与图文微调 MCP App 画布',
                mimeType: MCP_APP_MIME_TYPE,
              },
            ],
          },
        };
      }

      if (method === 'resources/read') {
        if (params?.uri !== SLIDE_EDITOR_URI) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Unknown resource URI: ${params?.uri}` },
          };
        }
        const htmlText = await fsp.readFile(EDITOR_HTML_PATH, 'utf8');
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri: SLIDE_EDITOR_URI,
                mimeType: MCP_APP_MIME_TYPE,
                text: htmlText,
                _meta: {
                  ui: {
                    prefersBorder: true,
                    csp: { connectDomains: [], resourceDomains: [] },
                  },
                },
              },
            ],
          },
        };
      }

      if (method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id,
          result: { tools: TOOL_DEFINITIONS },
        };
      }

      if (method === 'tools/call') {
        const result = await callTool(params?.name, params?.arguments);
        return { jsonrpc: '2.0', id, result };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: error.message },
      };
    }
  }

  return { handleJsonRpc, callTool };
}

async function runStdioServer() {
  const dispatcher = createSlideEditorMcpDispatcher();
  let buffer = Buffer.alloc(0);
  let framingMode = null; // 'line' | 'content-length'

  function sendResponse(responseObj) {
    if (!responseObj) return;
    const json = JSON.stringify(responseObj);
    if (framingMode === 'content-length') {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  }

  async function drainBuffer() {
    while (buffer.length > 0) {
      const headerProbe = buffer.subarray(0, Math.min(buffer.length, 32)).toString('ascii');
      if (headerProbe.startsWith('Content-Length:')) {
        framingMode = 'content-length';
        const sepIdx = buffer.indexOf('\r\n\r\n');
        if (sepIdx === -1) return;
        const headerStr = buffer.subarray(0, sepIdx).toString('ascii');
        const match = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(sepIdx + 4);
          continue;
        }
        const bodyLen = Number(match[1]);
        const totalLen = sepIdx + 4 + bodyLen;
        if (buffer.length < totalLen) return;
        const rawJson = buffer.subarray(sepIdx + 4, totalLen).toString('utf8');
        buffer = buffer.subarray(totalLen);
        const parsed = JSON.parse(rawJson);
        const res = await dispatcher.handleJsonRpc(parsed);
        sendResponse(res);
      } else {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) return;
        framingMode = framingMode || 'line';
        const line = buffer.subarray(0, nlIdx).toString('utf8').trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (!line) continue;
        const parsed = JSON.parse(line);
        const res = await dispatcher.handleJsonRpc(parsed);
        sendResponse(res);
      }
    }
  }

  let queue = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    queue = queue.then(drainBuffer).catch((err) => {
      process.stderr.write(`[rca-slide-editor] error: ${err.message}\n`);
    });
  });
}

const isMain = import.meta.main
  ?? (Boolean(process.argv[1]) && fs.existsSync(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)));

if (isMain) {
  await runStdioServer();
}
