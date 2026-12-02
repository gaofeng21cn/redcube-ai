import {
  test,
  assert,
  runReviewWithDecorativeGroundOverlap,
  runReviewWithInconsistentPageNumbers,
} from './shared.js';

test('shared screenshot review ignores decorative ground containers for occlusion', () => {
  const payload = runReviewWithDecorativeGroundOverlap();
  assert.equal(payload.status, 'pass');
  assert.equal(payload.slide_reviews[0].checks.occlusion_free, true);
  assert.deepEqual(payload.slide_reviews[0].metrics.overlaps, []);
});

test('shared screenshot review accepts different page number styles', () => {
  const payload = runReviewWithInconsistentPageNumbers();
  assert.equal(payload.status, 'pass');
  assert.equal(payload.slide_reviews.length, 2);
  assert.deepEqual(payload.slide_reviews.flatMap((slide) => slide.issues), []);
});
