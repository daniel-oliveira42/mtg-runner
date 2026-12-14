import { randomBytes } from 'node:crypto';
import { runWrangler } from './wrangler';

// Supply the existing shared value to reapply it after a partial deployment.
const secret = process.env.EDGE_PROXY_SECRET?.trim() || randomBytes(32).toString('base64url');
const pagesProject = process.env.PAGES_PROJECT?.trim() || 'mtg-runner';

console.log('Setting Worker EDGE_PROXY_SECRET.');
runWrangler(['secret', 'put', 'EDGE_PROXY_SECRET'], secret);
console.log('Setting Pages EDGE_PROXY_SECRET.');
runWrangler(['pages', 'secret', 'put', 'EDGE_PROXY_SECRET', '--project-name', pagesProject], secret);
