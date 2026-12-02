#!/usr/bin/env node
// @ts-nocheck
import fs from 'node:fs';
import process from 'node:process';

function gate(gateId, failures) {
  return { gate_id: gateId, status: failures.length ? 'failed' : 'passed', failures };
}

export function evaluateNativePptBenchmark({ fixture, suite, packageReadback }) {
  const authoredSlides = suite.editable_shape_plan.slides;
  const packageSlides = packageReadback.slides || [];
  const pageFailures = [];
  const objectFailures = [];
  const relationshipFailures = [];
  if (packageReadback.slide_count !== authoredSlides.length || packageSlides.length !== authoredSlides.length) {
    pageFailures.push({ expected: authoredSlides.length, actual: packageSlides.length });
  }
  for (const [index, authored] of authoredSlides.entries()) {
    const actual = packageSlides[index];
    if (!actual) continue;
    const objects = new Map(actual.objects.map((object) => [object.name, object]));
    for (const shape of authored.native_shapes) {
      if (!objects.has(shape.shape_id)) {
        objectFailures.push({ slide_id: authored.slide_id, name: shape.shape_id });
      }
    }
    for (const object of actual.objects) {
      const contentType = String(object.content_type || '').toLowerCase();
      const brokenPicture = object.kind === 'picture'
        && (!object.relationship_resolved || !contentType.startsWith('image/') || !object.embedded_size_bytes);
      const brokenChart = object.kind === 'chart'
        && (!object.relationship_resolved || !contentType.includes('drawingml.chart'));
      if (brokenPicture || brokenChart) {
        relationshipFailures.push({ slide_id: authored.slide_id, name: object.name, kind: object.kind });
      }
    }
  }
  const gates = [
    gate('page_count', pageFailures),
    gate('authored_objects_present', objectFailures),
    gate('package_relationship_integrity', relationshipFailures),
  ];
  const failures = gates.filter((item) => item.status === 'failed');
  return {
    schema_version: 1,
    verdict_kind: 'native_ppt_package_verification',
    status: failures.length ? 'route_back_candidate' : 'pass_candidate',
    fixture_id: fixture.fixture_id,
    suite_id: suite.suite_id,
    gates,
    failures,
    authority: { owner_verdict_claimed: false },
  };
}

function cliArg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

if (import.meta.main) {
  const fixture = readJson(cliArg('--fixture'));
  const suiteId = cliArg('--suite-id');
  const suite = suiteId ? fixture.suites.find((item) => item.suite_id === suiteId) : fixture.suites[0];
  if (!suite) throw new Error('Benchmark fixture does not contain the requested suite');
  const verdict = evaluateNativePptBenchmark({
    fixture, suite, packageReadback: readJson(cliArg('--package-readback')),
  });
  fs.writeFileSync(cliArg('--output'), JSON.stringify(verdict, null, 2) + '\n');
  if (verdict.status !== 'pass_candidate') process.exitCode = 1;
}
