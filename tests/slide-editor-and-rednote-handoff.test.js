import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  buildRednotePostBundle,
  handoffToRednoteSteward,
  inspectRednotePostBundle,
} from '../agent/tools/rednote-post-bundle.mjs';
import {
  MCP_APP_MIME_TYPE,
  SLIDE_EDITOR_URI,
  createSlideEditorMcpDispatcher,
} from '../agent/tools/slide-editor-mcp.mjs';
import { mkUserScopedTestWorkspace } from './helpers/test-workspace.js';

const repoRoot = path.resolve('.');
const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'base64',
);

function readJson(relPath) {
  return JSON.parse(readFileSync(path.join(repoRoot, relPath), 'utf8'));
}

test('opl-package.json v0.3.19 locks version parity and declares rca.slide-editor MCP App + CLI bins', () => {
  const oplPkg = readJson('opl-package.json');
  const npmPkg = readJson('package.json');
  const npmLock = readJson('package-lock.json');
  const pyproject = readFileSync(path.join(repoRoot, 'pyproject.toml'), 'utf8');

  assert.equal(oplPkg.identity.version, npmPkg.version);
  assert.equal(oplPkg.identity.version, npmLock.version);
  assert.equal(oplPkg.identity.version, npmLock.packages[''].version);
  assert.match(pyproject, new RegExp(`^version\\s*=\\s*"${oplPkg.identity.version}"`, 'm'));

  const mcpServer = oplPkg.provides.mcp_servers.find((s) => s.id === 'rca-slide-editor');
  assert.ok(mcpServer, 'Expected rca-slide-editor in provides.mcp_servers');
  assert.equal(mcpServer.transport, 'stdio');
  assert.equal(existsSync(path.join(repoRoot, mcpServer.command)), true);

  for (const binEntry of oplPkg.provides.cli_bin) {
    assert.equal(existsSync(path.join(repoRoot, binEntry.path)), true, binEntry.path);
  }

  const mcpApp = oplPkg.ui.mcp_apps.find((app) => app.id === 'rca.slide-editor');
  assert.ok(mcpApp, 'Expected rca.slide-editor in ui.mcp_apps');
  assert.equal(mcpApp.mcp_server_id, 'rca-slide-editor');
  assert.equal(mcpApp.resource_uri, SLIDE_EDITOR_URI);
  assert.deepEqual(mcpApp.host_capabilities, ['theme_sync', 'workspace_read']);

  const shortcut = oplPkg.identity.home_shortcuts.find((s) => s.id === 'open_slide_editor');
  assert.ok(shortcut);
  assert.deepEqual(shortcut.target, { kind: 'mcp_app', ref: 'rca.slide-editor' });
});

test('absorbed slide-editor.html preserves standalone zero-dep editor contract plus MCP App ext-apps bridge', () => {
  const editorPath = path.join(repoRoot, 'apps', 'slide-editor', 'slide-editor.html');
  assert.equal(existsSync(editorPath), true);
  const content = readFileSync(editorPath, 'utf8');

  // Original html-presentation-editor behavioral & sanitization invariants
  for (const marker of [
    'textarea id="source-input"',
    'iframe id="preview-frame"',
    'input id="image-picker"',
    'button id="toggle-code"',
    'button id="export-html"',
    'sandbox="allow-same-origin"',
    'edited_presentation.html',
    'FileReader',
    'readAsDataURL',
    'contenteditable',
    'DOMParser',
    'XMLSerializer',
    'data-editor-style',
    'data-editor-editable',
    'Blob',
    'URL.createObjectURL',
    // Multi-slide & OPL Studio MCP App (ext-apps 2026-01-26) bridge markers
    'id="slide-nav"',
    'ui/initialize',
    'ui/notifications/initialized',
    'ui/notifications/tool-result',
    'ui/update-model-context',
    'slide_editor_save',
    'rednote_export_post_bundle',
  ]) {
    assert.ok(content.includes(marker), `Missing marker in slide-editor.html: ${marker}`);
  }
  assert.ok(
    content.includes("querySelectorAll('script')") || content.includes('querySelectorAll("script")'),
  );
  assert.ok(content.includes(".startsWith('on')") || content.includes('.startsWith("on")'));
});

test('rca-slide-editor MCP server handles stdio JSON-RPC, workspace read/save, security guards, and rednote export', async () => {
  const ws = mkUserScopedTestWorkspace('slideforge-mcp-editor-');
  const outside = mkUserScopedTestWorkspace('slideforge-mcp-outside-');
  mkdirSync(path.join(ws, 'deliverables'), { recursive: true });

  const initialHtml = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Deck</title></head><body><h1>原始幻灯片标题</h1></body></html>';
  writeFileSync(path.join(ws, 'deliverables', 'deck.html'), initialHtml, 'utf8');
  writeFileSync(path.join(ws, 'deliverables', 'card-01.png'), ONE_BY_ONE_PNG);
  writeFileSync(path.join(outside, 'secret.html'), '<h1>Outside</h1>', 'utf8');
  symlinkSync(path.join(outside, 'secret.html'), path.join(ws, 'deliverables', 'escape.html'));

  // 1. Subprocess stdio JSON-RPC handshake + resource read verification
  const rpcInput = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: SLIDE_EDITOR_URI } }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open_slide_editor', arguments: { html_path: 'deliverables/deck.html' } } }),
  ].join('\n') + '\n';

  const stdioRun = spawnSync(process.execPath, ['agent/tools/slide-editor-mcp.mjs'], {
    cwd: repoRoot,
    input: rpcInput,
    encoding: 'utf8',
    env: { ...process.env, OPL_PROFILE_WORKSPACE: ws, OPL_SLIDEFORGE_WORKSPACE: ws },
  });
  assert.equal(stdioRun.status, 0, stdioRun.stderr);
  const responses = stdioRun.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.name, 'rca-slide-editor');
  assert.equal(responses[1].result.contents[0].mimeType, MCP_APP_MIME_TYPE);
  assert.ok(responses[1].result.contents[0].text.includes('OPL SlideForge'));
  assert.equal(responses[2].result.structuredContent.html_path, 'deliverables/deck.html');
  assert.ok(responses[2].result.structuredContent.html.includes('原始幻灯片标题'));

  // 2. Dispatcher save, script rejection, symlink containment, and officecli probe
  const dispatcher = createSlideEditorMcpDispatcher({
    defaultWorkspaceRoot: ws,
    env: { ...process.env, OPL_PROFILE_WORKSPACE: ws, OPL_OFFICECLI_BIN: '/nonexistent/officecli' },
  });

  const escapeLoad = await dispatcher.callTool('slide_editor_load', { html_path: 'deliverables/escape.html' });
  assert.equal(escapeLoad.isError, true);

  const traversalSave = await dispatcher.callTool('slide_editor_save', {
    html_path: '../escaped.html',
    html: initialHtml,
  });
  assert.equal(traversalSave.isError, true);

  const dirtyScriptSave = await dispatcher.callTool('slide_editor_save', {
    html_path: 'deliverables/deck.html',
    html: '<!doctype html><html><body><script>alert(1)</script></body></html>',
  });
  assert.equal(dirtyScriptSave.isError, true);

  const editedHtml = initialHtml.replace('原始幻灯片标题', '微调后正式汇报标题');
  const cleanSave = await dispatcher.callTool('slide_editor_save', {
    html_path: 'deliverables/deck.html',
    html: editedHtml,
  });
  assert.equal(cleanSave.isError, undefined);
  assert.equal(readFileSync(path.join(ws, 'deliverables', 'deck.html'), 'utf8'), editedHtml);
  assert.equal(existsSync(path.join(ws, 'deliverables', '.slide-edit-receipt.json')), true);

  writeFileSync(path.join(ws, 'deliverables', 'dummy.pptx'), 'placeholder');
  const officeProbe = await dispatcher.callTool('slide_editor_inspect_office', {
    office_path: 'deliverables/dummy.pptx',
  });
  assert.equal(officeProbe.isError, undefined);
  assert.equal(officeProbe.structuredContent.available, false);

  // 3. Export rednote-steward post.json package directly through MCP tool
  const bundleCall = await dispatcher.callTool('rednote_export_post_bundle', {
    bundle_dir: 'deliverables/xhs-bundle',
    account: 'gaofeng_med',
    title: '肠癌早筛三个核心信号',
    body: '结合临床指南整理三项高危信号，建议按风险分层复查。\n#肠癌早筛 #医学科普',
    topics: ['消化健康'],
    images: ['deliverables/card-01.png'],
    source_html_path: 'deliverables/deck.html',
    series_id: 'crc-screening-2026',
    episode: 1,
    enqueue: false,
  });
  assert.equal(bundleCall.isError, undefined);
  assert.equal(bundleCall.structuredContent.ok, true);
  assert.equal(bundleCall.structuredContent.enqueued, false);
  assert.deepEqual(bundleCall.structuredContent.warnings, []);
});

const ONE_BY_ONE_PNG_ALT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC',
  'base64',
);

test('rednote-post-bundle matches rednote-steward fingerprint 1-to-1 and supports xhs-ops prepare handoff', async () => {
  const ws = mkUserScopedTestWorkspace('slideforge-rednote-parity-');
  const srcHtml = path.join(ws, 'cards.html');
  const card1 = path.join(ws, 'slide-1.png');
  const card2 = path.join(ws, 'slide-2.png');
  writeFileSync(srcHtml, '<!doctype html><html><body><h1>Card Source</h1></body></html>', 'utf8');
  writeFileSync(card1, ONE_BY_ONE_PNG);
  writeFileSync(card2, ONE_BY_ONE_PNG_ALT);

  const bundleDir = path.join(ws, 'publish', 'rednote-pkg');
  const { inspected, receipt } = await buildRednotePostBundle({
    bundleDir,
    account: 'opl_lab',
    title: '学术汇报视觉提纯法',
    body: '把复杂机制拆成一张主判断卡与两张证据卡。\n#学术汇报 #知识可视化',
    topics: ['科研工具'],
    images: [card1, card2],
    sourceHtmlPath: srcHtml,
    seriesId: 'visual-craft',
    episode: 2,
    contentType: 'academic-slides',
    declarations: { original: true, aiGenerated: true },
  });

  assert.equal(receipt.status, 'bundle_ready');
  assert.equal(inspected.imageCount, 2);
  assert.deepEqual(inspected.topics, ['科研工具', '学术汇报', '知识可视化']);
  assert.equal(inspected.warnings.length, 0);
  assert.equal(inspected.mediaLineage.length, 2);

  const standaloneInspect = await inspectRednotePostBundle(bundleDir);
  assert.equal(standaloneInspect.fingerprint, inspected.fingerprint);

  // If sibling rednote-steward checkout exists on this workstation, prove 100% byte-identical fingerprint parity!
  const siblingRednotePkgLib = path.resolve(repoRoot, '../app/rednote-steward/src/lib/package.mjs');
  if (existsSync(siblingRednotePkgLib)) {
    const { inspectPackage } = await import(pathToFileURL(siblingRednotePkgLib).href);
    const stewardInspected = await inspectPackage(bundleDir);
    assert.equal(stewardInspected.fingerprint, inspected.fingerprint);
    assert.deepEqual(stewardInspected.warnings, []);
    assert.equal(stewardInspected.mediaLineage.length, 2);
  }

  // Verify optional queue handoff contract (`xhs-ops prepare <bundleDir> --json`)
  const fakeCalls = [];
  const fakeXhsBin = path.join(ws, 'fake-xhs-ops');
  writeFileSync(fakeXhsBin, '#!/usr/bin/env sh\nexit 0\n', { mode: 0o755 });
  const enqueued = await handoffToRednoteSteward(bundleDir, {
    enqueue: true,
    xhsOpsBin: fakeXhsBin,
    runner: (cmd, args) => {
      fakeCalls.push({ cmd, args });
      return {
        status: 0,
        stdout: JSON.stringify({ taskId: 'task-xhs-001', status: 'prepared' }),
        stderr: '',
      };
    },
  });
  assert.equal(enqueued.enqueued, true);
  assert.equal(enqueued.rednote_steward_task.taskId, 'task-xhs-001');
  assert.equal(fakeCalls.length, 1);
  assert.deepEqual(fakeCalls[0].args, ['prepare', bundleDir, '--json']);
});

test('SM-058a: slide_editor_save enforces expected_sha256 CAS, preserves multi-file/per-slide receipts, and serializes concurrent saves', async () => {
  const ws = mkUserScopedTestWorkspace('slideforge-sm058a-cas-');
  mkdirSync(path.join(ws, 'deck'), { recursive: true });
  const dispatcher = createSlideEditorMcpDispatcher({
    defaultWorkspaceRoot: ws,
    env: { ...process.env, OPL_PROFILE_WORKSPACE: ws },
  });

  const slideA1 = '<!doctype html><html><body><section id="s1"><h1>A1</h1></section><section id="s2"><h1>A2</h1></section></body></html>';
  const slideB1 = '<!doctype html><html><body><section id="b1"><h1>B1</h1></section></body></html>';

  const [saveA, saveB] = await Promise.all([
    dispatcher.callTool('slide_editor_save', { html_path: 'deck/a.html', html: slideA1 }),
    dispatcher.callTool('slide_editor_save', { html_path: 'deck/b.html', html: slideB1 }),
  ]);
  assert.equal(saveA.isError, undefined);
  assert.equal(saveB.isError, undefined);

  const receiptPath = path.join(ws, 'deck', '.slide-edit-receipt.json');
  const receipt1 = JSON.parse(readFileSync(receiptPath, 'utf8'));
  assert.ok(receipt1.files['deck/a.html'], 'Expected deck/a.html entry preserved in multi-file receipt');
  assert.ok(receipt1.files['deck/b.html'], 'Expected deck/b.html entry preserved in multi-file receipt');
  assert.equal(receipt1.files['deck/a.html'].slides.length, 2);
  assert.equal(receipt1.files['deck/b.html'].slides.length, 1);

  // Stale expected_sha256 must fail with CAS_CONFLICT without overwriting file
  const staleRes = await dispatcher.callTool('slide_editor_save', {
    html_path: 'deck/a.html',
    html: slideA1.replace('A1', 'OVERWRITTEN'),
    expected_sha256: '0'.repeat(64),
  });
  assert.equal(staleRes.isError, true);
  assert.match(staleRes.structuredContent.error, /CAS_CONFLICT/);
  assert.equal(readFileSync(path.join(ws, 'deck', 'a.html'), 'utf8'), slideA1);

  // Matching expected_sha256 advances revision cleanly
  const slideA2 = slideA1.replace('A1', 'A1-Updated');
  const validCas = await dispatcher.callTool('slide_editor_save', {
    html_path: 'deck/a.html',
    html: slideA2,
    expected_sha256: saveA.structuredContent.sha256,
  });
  assert.equal(validCas.isError, undefined);
  assert.equal(validCas.structuredContent.revision, 2);
});

test('SM-058a: rednote bundle prunes stale assets, writes two-phase handoff receipts, and enforces terminal monotonicity', async () => {
  const ws = mkUserScopedTestWorkspace('slideforge-sm058a-bundle-');
  const srcHtml = path.join(ws, 'source.html');
  const card1 = path.join(ws, 'card-a.png');
  const card2 = path.join(ws, 'card-b.png');
  writeFileSync(srcHtml, '<!doctype html><html><body><h1>V1</h1></body></html>', 'utf8');
  writeFileSync(card1, ONE_BY_ONE_PNG);
  writeFileSync(card2, ONE_BY_ONE_PNG_ALT);

  const bundleDir = path.join(ws, 'xhs-pkg');
  await buildRednotePostBundle({
    bundleDir,
    account: 'opl_lab',
    title: '第一版两张图',
    body: '第一版正文 #科普',
    images: [card1, card2],
    sourceHtmlPath: srcHtml,
  });
  assert.equal(existsSync(path.join(bundleDir, '02-card-b.png')), true);
  assert.equal(existsSync(path.join(bundleDir, 'sources', 'source-source.html')), true);

  // Source HTML CAS mismatch rejected
  await assert.rejects(
    () => buildRednotePostBundle({
      bundleDir,
      account: 'opl_lab',
      title: 'CAS校验失败',
      body: '正文 #科普',
      images: [card1],
      sourceHtmlPath: srcHtml,
      sourceExpectedSha256: 'f'.repeat(64),
    }),
    /SOURCE_CAS_CONFLICT/,
  );

  // Rebuild with 1 image and no sourceHtmlPath must prune stale 02-card-b.png and stale sources/source-source.html
  await buildRednotePostBundle({
    bundleDir,
    account: 'opl_lab',
    title: '第二版单张图',
    body: '第二版正文 #科普',
    images: [card1],
  });
  assert.equal(existsSync(path.join(bundleDir, '01-card-a.png')), true);
  assert.equal(existsSync(path.join(bundleDir, '02-card-b.png')), false);
  assert.equal(existsSync(path.join(bundleDir, 'sources', 'source-source.html')), false);

  // Failed handoff records handoff_failed after pre-writing handoff_in_progress
  const fakeXhsBin = path.join(ws, 'fake-xhs-ops');
  writeFileSync(fakeXhsBin, '#!/usr/bin/env sh\nexit 0\n', { mode: 0o755 });
  const receiptPath = path.join(bundleDir, 'slideforge-handoff-receipt.json');
  let observedDuringRunner = null;

  await assert.rejects(
    () => handoffToRednoteSteward(bundleDir, {
      enqueue: true,
      xhsOpsBin: fakeXhsBin,
      runner: () => {
        observedDuringRunner = JSON.parse(readFileSync(receiptPath, 'utf8')).status;
        return { status: 1, stdout: '', stderr: 'simulated queue rejection' };
      },
    }),
    /simulated queue rejection/,
  );
  assert.equal(observedDuringRunner, 'handoff_in_progress');
  assert.equal(JSON.parse(readFileSync(receiptPath, 'utf8')).status, 'handoff_failed');

  // Retry succeeds and transitions to terminal enqueued_in_rednote_steward
  await handoffToRednoteSteward(bundleDir, {
    enqueue: true,
    xhsOpsBin: fakeXhsBin,
    runner: () => ({ status: 0, stdout: JSON.stringify({ taskId: 'task-002' }), stderr: '' }),
  });
  assert.equal(JSON.parse(readFileSync(receiptPath, 'utf8')).status, 'enqueued_in_rednote_steward');

  // Terminal monotonicity: duplicate enqueue and silent rebuild without force are both rejected
  await assert.rejects(
    () => handoffToRednoteSteward(bundleDir, {
      enqueue: true,
      xhsOpsBin: fakeXhsBin,
      runner: () => ({ status: 0, stdout: '{}', stderr: '' }),
    }),
    /TERMINAL_STATE_CONFLICT/,
  );
  await assert.rejects(
    () => buildRednotePostBundle({
      bundleDir,
      account: 'opl_lab',
      title: '试图覆盖已入队包',
      body: '正文 #科普',
      images: [card1],
    }),
    /TERMINAL_STATE_CONFLICT/,
  );
});

test('SE-011a: slide_editor_inspect_office runs text and issues probes concurrently without blocking event loop and enforces SIGKILL timeout', async () => {
  const ws = mkUserScopedTestWorkspace('slideforge-se011a-async-office-');
  mkdirSync(path.join(ws, 'deliverables'), { recursive: true });
  writeFileSync(path.join(ws, 'deliverables', 'deck.pptx'), 'placeholder');

  const traceFile = path.join(ws, 'probe-trace.log');
  const slowOfficeBin = path.join(ws, 'fake-officecli-slow.sh');
  writeFileSync(
    slowOfficeBin,
    `#!/bin/sh\necho "start:$3" >> "${traceFile}"\nsleep 0.2\necho "end:$3" >> "${traceFile}"\necho "mode=$3"\n`,
    { mode: 0o755 },
  );

  const dispatcher = createSlideEditorMcpDispatcher({
    defaultWorkspaceRoot: ws,
    env: {
      ...process.env,
      OPL_PROFILE_WORKSPACE: ws,
      OPL_OFFICECLI_BIN: slowOfficeBin,
    },
  });

  let timerTicks = 0;
  const interval = setInterval(() => {
    timerTicks += 1;
  }, 25);

  const res = await dispatcher.callTool('slide_editor_inspect_office', {
    office_path: 'deliverables/deck.pptx',
  });
  clearInterval(interval);

  assert.equal(res.isError, undefined);
  assert.equal(res.structuredContent.available, true);
  assert.equal(res.structuredContent.text_ok, true);
  assert.equal(res.structuredContent.timed_out, false);
  assert.equal(res.structuredContent.text_preview, 'mode=text');
  assert.equal(res.structuredContent.issues_output, 'mode=issues');
  assert.ok(timerTicks >= 2, `Expected event loop to tick while officecli ran, got ${timerTicks}`);
  const traceLines = readFileSync(traceFile, 'utf8').trim().split('\n');
  const firstEndIndex = traceLines.findIndex((line) => line.startsWith('end:'));
  assert.equal(firstEndIndex, 2, `Expected both probes to start before either exited, got ${traceLines.join(', ')}`);

  const pidFile = path.join(ws, 'wedged.pid');
  const wedgedOfficeBin = path.join(ws, 'fake-officecli-wedged.sh');
  writeFileSync(
    wedgedOfficeBin,
    `#!/bin/sh\ntrap '' TERM\nif [ "$3" = "text" ]; then echo $$ > "${pidFile}"; fi\nsleep 30\n`,
    { mode: 0o755 },
  );
  const timeoutDispatcher = createSlideEditorMcpDispatcher({
    defaultWorkspaceRoot: ws,
    env: {
      ...process.env,
      OPL_PROFILE_WORKSPACE: ws,
      OPL_OFFICECLI_BIN: wedgedOfficeBin,
      OPL_OFFICECLI_TIMEOUT_MS: '600',
    },
  });
  const timedOutRes = await timeoutDispatcher.callTool('slide_editor_inspect_office', {
    office_path: 'deliverables/deck.pptx',
  });
  assert.equal(timedOutRes.structuredContent.text_ok, false);
  assert.equal(timedOutRes.structuredContent.timed_out, true);
  const wedgedPid = Number(readFileSync(pidFile, 'utf8').trim());
  assert.ok(wedgedPid > 0);
  assert.throws(() => process.kill(wedgedPid, 0), /ESRCH/);
});
