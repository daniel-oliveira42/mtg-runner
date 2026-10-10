import { expect, it } from 'vitest';
import { act, decide } from '../../engine/test/helpers';
import { nameOf, onField, put, resolveAll } from './deckGame';
import { game } from './auditGame';

it.each(['targets', 'stack', 'resolution'] as const)('retains the departing Plains while waiting at %s, including saved states', phase => {
  let s = put(game(['Emeria Shepherd', 'Sol Ring', 'Plains']), 0, 'Sol Ring', 'graveyard');
  const target = s.zones[0]!.graveyard.find(id => nameOf(s, id) === 'Sol Ring')!;
  s = put(put(s, 0, 'Emeria Shepherd', 'battlefield'), 0, 'Plains', 'battlefield');
  const land = onField(s, 'Plains')[0]!;
  if (phase !== 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
  if (phase === 'resolution') s = resolveAll(s);
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: land, to: 'hand' }).state;
  // Losing the Shepherd itself does not remove the already triggered ability.
  s = act(s, { type: 'manual.moveCard', seat: 0, objectId: onField(s, 'Emeria Shepherd')[0]!, to: 'hand' }).state;
  s = JSON.parse(JSON.stringify(s));
  if (phase === 'targets') s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: target }] }).state;
  s = resolveAll(s);
  s = decide(s, { kind: 'optional', accept: true }).state;
  expect(s.pending).toMatchObject({ kind: 'optional', prompt: 'Devolver ao campo em vez da mão?' });
  s = decide(s, { kind: 'optional', accept: true }).state;
  expect(onField(s, 'Sol Ring')).toHaveLength(1);
});
