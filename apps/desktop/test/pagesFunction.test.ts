import { describe, expect, it } from 'vitest';
import * as desktop from '../functions/api/edge/[[path]]';
import * as root from '../../../functions/api/edge/[[path]]';

describe('Pages deployment roots', () => {
  it('exposes the same default and method-specific handlers from both entry points', () => {
    expect(desktop).toMatchObject({
      onRequest: root.onRequest,
      onRequestGet: root.onRequest,
      onRequestPost: root.onRequest,
      onRequestOptions: root.onRequest,
    });
  });
});
