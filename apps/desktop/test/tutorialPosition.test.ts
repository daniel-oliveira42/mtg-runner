import { describe, expect, it } from 'vitest';
import { overlaps, tutorialDropTarget, tutorialPosition, type Rect } from '../src/ui/tutorialPosition';

describe('contextual tutorial placement', () => {
  const size = { width: 280, height: 210 };
  const screen = { width: 1000, height: 700 };
  it('chooses the available side at each edge without clamping over a target', () => {
    for (const target of [
      { left: 10, top: 240, width: 90, height: 140 },
      { left: 900, top: 240, width: 90, height: 140 },
      { left: 410, top: 10, width: 180, height: 40 },
      { left: 410, top: 650, width: 180, height: 40 },
    ]) {
      const position = tutorialPosition(target, size, screen);
      expect(position.side).not.toBe('dock');
      expect(overlaps({ ...position, ...size }, target)).toBe(false);
      expect(position.left).toBeGreaterThanOrEqual(10);
      expect(position.top).toBeGreaterThanOrEqual(10);
      expect(position.left + size.width).toBeLessThanOrEqual(screen.width - 10);
      expect(position.top + size.height).toBeLessThanOrEqual(screen.height - 10);
    }
  });
  it('avoids the movement destination and keeps a whole open menu clear when room exists', () => {
    const target = { left: 390, top: 400, width: 60, height: 30 };
    const destination = { left: 464, top: 240, width: 350, height: 300 };
    const menu = { left: 320, top: 200, width: 130, height: 330 };
    const position = tutorialPosition(target, size, screen, [destination], [menu]);
    expect(position.side).toBe('left');
    for (const obstacle of [target, destination, menu]) expect(overlaps({ ...position, ...size }, obstacle)).toBe(false);
  });
  it('allows a text-only hint inside a full-screen panel while protecting its controls', () => {
    const target = { left: 300, top: 250, width: 60, height: 30 };
    const footer = { left: 0, top: 620, width: 1000, height: 80 };
    const position = tutorialPosition(target, size, screen, [footer], [{ left: 0, top: 0, ...screen }]);
    expect(position.side).not.toBe('dock');
    expect(overlaps({ ...position, ...size }, target)).toBe(false);
    expect(overlaps({ ...position, ...size }, footer)).toBe(false);
  });
  it('uses space above the field when placing beside the hand would cover the destination', () => {
    const target = { left: 220, top: 630, width: 104, height: 60 };
    const field = { left: 10, top: 440, width: 960, height: 170 };
    const position = tutorialPosition(target, size, screen, [field]);
    expect(position.side).toBe('above');
    expect(overlaps({ ...position, ...size }, target)).toBe(false);
    expect(overlaps({ ...position, ...size }, field)).toBe(false);
  });
  it('uses the available vertical space on narrow screens', () => {
    const target: Rect = { left: 20, top: 450, width: 100, height: 140 };
    const position = tutorialPosition(target, { width: 260, height: 180 }, { width: 320, height: 700 });
    expect(position.side).toBe('above');
    expect(overlaps({ ...position, width: 260, height: 180 }, target)).toBe(false);
  });
  it('docks if there is no space or no target, without retaining an old position', () => {
    expect(tutorialPosition(null, size, screen).side).toBe('dock');
    expect(tutorialPosition({ left: 0, top: 0, width: 320, height: 400 }, size, { width: 320, height: 400 }).side).toBe('dock');
    expect(tutorialPosition(null, size, { width: 320, height: 700 }).left).toBe(20);
  });
  it('marks an empty landing area inside the battlefield without outlining its cards', () => {
    const field = { left: 10, top: 440, width: 960, height: 170 };
    const card = { left: 20, top: 450, width: 104, height: 145 };
    const drop = tutorialDropTarget(field, [card]);
    expect(drop.left).toBe(830);
    expect(drop.width).toBe(140);
    expect(overlaps(drop, card)).toBe(false);
    expect(drop.top).toBeGreaterThanOrEqual(field.top);
    expect(drop.top + drop.height).toBeLessThanOrEqual(field.top + field.height);
  });
});
