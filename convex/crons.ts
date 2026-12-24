import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

crons.interval('delete expired sessions', { minutes: 15 }, internal.retention.sweep);

export default crons;
