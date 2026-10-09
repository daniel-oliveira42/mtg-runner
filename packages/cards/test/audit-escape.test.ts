import { describe, expect, it } from 'vitest';
import { act, decide } from '../../engine/test/helpers';
import { activate, game } from './auditGame';
import { onField, put, resolveAll } from './deckGame';

describe('Escape Tunnel', () => {
  it.each([false, true])('rechecks power at resolution; growth before resolution = %s', before => {
    let s = game(['Escape Tunnel', 'Segovian Angel', 'Forest']);
    s = put(s, 0, 'Escape Tunnel', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    const angel = onField(s, 'Segovian Angel')[0]!;
    const tunnel = onField(s, 'Escape Tunnel')[0]!;
    s = activate(s, tunnel, 1);
    expect(s.pending).toMatchObject({ kind: 'targets', legal: [[{ kind: 'object', objectId: angel }]] });
    s = decide(s, { kind: 'targets', targets: [{ kind: 'object', objectId: angel }] }).state;
    expect(onField(s, 'Escape Tunnel')).toEqual([]);
    if (before) s = act(s, { type: 'manual.setCounters', seat: 0, objectId: angel, counter: '+1/+1', count: 2 }).state;
    s = resolveAll(s);
    if (!before) s = act(s, { type: 'manual.setCounters', seat: 0, objectId: angel, counter: '+1/+1', count: 2 }).state;
    expect(s.objects[angel]!.modifiers.some(m => m.flags?.includes('unblockable'))).toBe(!before);
  });

  it('offers its evasion ability for power two but not three', () => {
    let s = game(['Escape Tunnel', 'Segovian Angel', 'Forest']);
    s = put(s, 0, 'Escape Tunnel', 'battlefield');
    s = put(s, 0, 'Segovian Angel', 'battlefield');
    const angel = onField(s, 'Segovian Angel')[0]!;
    const tunnel = onField(s, 'Escape Tunnel')[0]!;
    const offered = () => s.pending?.kind === 'priority' && s.pending.options.some(o => o.kind === 'activate' && o.objectId === tunnel && o.abilityIndex === 1);
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: angel, counter: '+1/+1', count: 1 }).state;
    expect(offered()).toBe(true);
    s = act(s, { type: 'manual.setCounters', seat: 0, objectId: angel, counter: '+1/+1', count: 2 }).state;
    expect(offered()).toBe(false);
  });

  it('still fetches a basic tapped and shuffles after paying the sacrifice', () => {
    let s = put(game(['Escape Tunnel', 'Forest']), 0, 'Escape Tunnel', 'battlefield');
    s = activate(s, onField(s, 'Escape Tunnel')[0]!, 0);
    expect(onField(s, 'Escape Tunnel')).toEqual([]);
    s = resolveAll(s);
    expect(s.pending).toMatchObject({ kind: 'librarySearch', mustShuffle: true, max: 1 });
    if (s.pending?.kind !== 'librarySearch') throw new Error('expected search');
    s = decide(s, { kind: 'librarySearch', picks: [{ objectId: s.pending.candidates[0]!, to: 'battlefield' }], shuffle: false }).state;
    expect(s.objects[onField(s, 'Forest')[0]!]!.tapped).toBe(true);
  });
});
