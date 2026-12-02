import {
  test,
  assert,
  runReviewWithUntaggedTakeawayText,
  runReviewWithAdjacentReadableBlocksTooClose,
} from './shared.js';

test('shared screenshot review accepts audience text without QA markup', () => {
  const payload = runReviewWithUntaggedTakeawayText();
  assert.equal(payload.status, 'pass');
  assert.deepEqual(payload.slide_reviews[0].issues, []);
});

test('shared screenshot review accepts adjacent text that fits without overlap', () => {
  const payload = runReviewWithAdjacentReadableBlocksTooClose();
  assert.equal(payload.status, 'pass');
  assert.deepEqual(payload.slide_reviews[0].issues, []);
});
