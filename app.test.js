import test from 'node:test';
import assert from 'node:assert/strict';
import { dateDaysAgo, missingSpecies } from './core.js';

test('dateDaysAgo returns an ISO calendar date', () => {
  assert.equal(dateDaysAgo(30, new Date('2026-08-29T12:00:00Z')), '2026-07-30');
});

test('missingSpecies removes taxa already observed', () => {
  const nearby = [{ count:3, taxon:{ id:1 } }, { count:2, taxon:{ id:2 } }];
  const observed = [{ count:1, taxon:{ id:2 } }];
  assert.deepEqual(missingSpecies(nearby, observed), [nearby[0]]);
});
