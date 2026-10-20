import { describe, expect, it } from 'vitest';
import type { ObjectView } from '@mtg-runner/engine';
import { attachmentDrop, canSnapAttachment, isDraggableAttachment } from '../src/ui/attachmentDrag';
import { attachmentsOf, layoutRow, stripChips } from '../src/ui/boardLayout';
import type { PlayerView } from '@mtg-runner/engine';

function card(objectId: number, over: Partial<ObjectView> = {}): ObjectView {
  return { objectId, cardId: objectId, oracleId: `test-${objectId}`, name: `Card ${objectId}`,
    zone: 'battlefield', controller: 0, owner: 0, types: ['Artifact'], subtypes: ['Equipment'],
    attachedTo: null, tapped: false, counters: {}, faceIndex: 0, modifiers: [], damage: 0,
    attacking: null, blocking: [], isToken: false, ...over } as ObjectView;
}

describe('equipment drag and snap', () => {
  it.each([2, 3])('keeps all cards in a saved %i-card cycle visible exactly once', (size) => {
    const field = Array.from({ length: size }, (_, i) => card(i + 1, {
      attachedTo: (i + 1) % size + 1,
      controller: i % 2 as 0 | 1,
    }));
    // A child outside the cycle must also remain reachable.
    field.push(card(size + 1, { attachedTo: 2 }));
    const view = { battlefield: field } as PlayerView;
    const drawn = [0, 1].flatMap((seat) => layoutRow(view, seat as 0 | 1, 'middle').groups
      .flatMap((g) => g.piles.flatMap((p) => p.slots.flatMap((s) => [s.host, ...s.attached]))));
    const expected = field.map((o) => o.objectId).sort();
    expect(drawn.map((o) => o.objectId).sort()).toEqual(expected);
    const chips = [0, 1].flatMap((seat) => stripChips(view, seat as 0 | 1).flatMap((c) => c.objects));
    expect(chips.map((o) => o.objectId).sort()).toEqual(expected);
    expect(attachmentsOf(field, 1).some((o) => o.objectId === 1)).toBe(false);
  });

  const equipment = card(1);
  const creature = card(2, { types: ['Creature'], subtypes: [] });
  const other = card(3, { types: ['Creature'], subtypes: [], controller: 1 });
  const land = card(4, { types: ['Land'], subtypes: [] });
  const battlefield = [equipment, creature, other, land];

  it('only starts with equipment on the battlefield; Aura rules are deferred', () => {
    expect(isDraggableAttachment(equipment)).toBe(true);
    expect(isDraggableAttachment(card(5, { zone: 'hand' }))).toBe(false);
    expect(isDraggableAttachment(card(6, { types: ['Enchantment'], subtypes: ['Aura'] }))).toBe(false);
    expect(isDraggableAttachment(creature)).toBe(false);
  });

  it('attaches to a creature and permits manual adjustments across seats', () => {
    expect(attachmentDrop(equipment, creature, false, battlefield)).toBe(2);
    expect(attachmentDrop(equipment, other, false, battlefield)).toBe(3);
  });

  it('switches hosts without a redundant detach and ignores the current host', () => {
    const attached = card(1, { attachedTo: 2 });
    expect(attachmentDrop(attached, other, false, battlefield)).toBe(3);
    expect(attachmentDrop(attached, creature, false, battlefield)).toBeUndefined();
  });

  it('detaches only an attached equipment dropped on empty battlefield', () => {
    const attached = card(1, { attachedTo: 2 });
    expect(attachmentDrop(attached, undefined, true, battlefield)).toBeNull();
    expect(attachmentDrop(attached, undefined, false, battlefield)).toBeUndefined();
    expect(attachmentDrop(equipment, undefined, true, battlefield)).toBeUndefined();
  });

  it('keeps the attachment when dropped on an invalid card or a departed host', () => {
    const attached = card(1, { attachedTo: 2 });
    expect(attachmentDrop(attached, land, false, battlefield)).toBeUndefined();
    expect(attachmentDrop(attached, card(2, { ...creature, zone: 'graveyard' }), false, battlefield)).toBeUndefined();
  });

  it('rejects self attachment and direct or indirect cycles', () => {
    const livingEquipment = card(1, { types: ['Artifact', 'Creature'] });
    const child = card(2, { ...creature, attachedTo: 1 });
    const grandchild = card(3, { ...other, attachedTo: 2 });
    const field = [livingEquipment, child, grandchild];
    expect(canSnapAttachment(livingEquipment, livingEquipment, field)).toBe(false);
    expect(canSnapAttachment(livingEquipment, child, field)).toBe(false);
    expect(canSnapAttachment(livingEquipment, grandchild, field)).toBe(false);
  });

  it('uses the existing board layout to snap under the host and return after detaching', () => {
    const attached = card(1, { attachedTo: 2 });
    const view = { battlefield: [attached, creature] } as PlayerView;
    const front = layoutRow(view, 0, 'front');
    expect(front.groups[0]!.piles[0]!.slots[0]!.attached.map((o) => o.objectId)).toEqual([1]);
    expect(layoutRow(view, 0, 'middle').groups).toHaveLength(0);
    view.battlefield = [equipment, creature];
    expect(layoutRow(view, 0, 'middle').groups[0]!.piles[0]!.slots[0]!.host.objectId).toBe(1);
  });
});
