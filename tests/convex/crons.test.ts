import { getFunctionName } from 'convex/server';
import { expect, it } from 'vitest';
import { internal } from '../../convex/_generated/api';
import crons from '../../convex/crons';

it('sweeps abandoned sessions every 15 minutes', () => {
  expect(Object.values(crons.crons)).toEqual([
    {
      name: getFunctionName(internal.retention.sweep),
      args: [{}],
      schedule: { type: 'interval', minutes: 15 },
    },
  ]);
});
