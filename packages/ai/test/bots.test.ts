import { describe, expect, it } from 'vitest';
import { fixtures, objectView, project, runGame, type GameConfig, type GameEvent, type GameState, type PlayerController, type Seat } from '@mtg-runner/engine';
import { LinearBot, RandomController } from '@mtg-runner/ai';
import { act, passUntil, start, twoPlayerConfig } from '../../engine/test/helpers';

const config = (seed: number, a = fixtures.RED_AGGRO, b = fixtures.GREEN_STOMPY): GameConfig => ({
  seed,
  format: 'freeform',
  defs: fixtures.ALL_FIXTURES,
  players: [
    { name: 'red', deck: a, manualAllowed: false },
    { name: 'green', deck: b, manualAllowed: false },
  ],
});

/** Every fixture with an activated or mana ability, plus enough of each color to cast them all. */
const ACTIVATED_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 10],
  [fixtures.FOREST, 8],
  [fixtures.SWAMP, 8],
  [fixtures.TEST_DORK, 6],
  [fixtures.TEST_PINGER, 6],
  [fixtures.TEST_RECLAIMER, 6],
  [fixtures.TEST_TINKERER, 6],
]);

/**
 * Every mana shape ADR-022 added, so the fuzzer plans payments where a source
 * is worth two mana, a pip is colorless and a mana's type is only decided at
 * payment time.
 */
const MANA_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 8],
  [fixtures.TEST_NEXUS, 8],
  [fixtures.TEST_OBELISK, 6],
  [fixtures.TEST_GROVE, 4],
  [fixtures.TEST_PLUMAGE, 6],
  [fixtures.TEST_SENTINEL, 4],
  [fixtures.TEST_TINKERER, 4],
]);

/** Every land shape ADR-028 added: entering tapped with and without a choice, painful, filtering, restricted. */
const LAND_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 6],
  [fixtures.FOREST, 6],
  [fixtures.TEST_PAINLAND, 3],
  [fixtures.TEST_CHECKLAND, 3],
  [fixtures.TEST_BATTLELAND, 3],
  [fixtures.TEST_SLOWLAND, 2],
  [fixtures.TEST_SHOCKLAND, 3],
  [fixtures.TEST_SNARL, 3],
  [fixtures.TEST_FILTER_LAND, 2],
  [fixtures.TEST_TAINTED_LAND, 2],
  [fixtures.TEST_RAIDER, 6],
  [fixtures.TEST_BEAR, 6],
]);

/** Every ADR-030 primitive: resolutions that stop to ask, edicts, discards, sacrifice/life costs, Treasures, new triggers. */
/** The modal spells (ADR-042) with creatures, artifacts and a planeswalker for their modes to find — or not find — targets. */
const MODAL_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 6],
  [fixtures.SWAMP, 5],
  [fixtures.PLAINS, 4],
  [fixtures.FOREST, 5],
  [fixtures.TEST_TRIAD_CHARM, 4],
  [fixtures.TEST_TWIN_COMMAND, 4],
  [fixtures.TEST_OMEN_SWEEP, 3],
  [fixtures.TEST_COMMAND_WILL, 3],
  [fixtures.TEST_BEAR, 3],
  [fixtures.TEST_OBELISK, 2],
  [fixtures.TEST_WALKER, 1],
]);

const PRIMITIVES_DECK = fixtures.deck([
  [fixtures.SWAMP, 8],
  [fixtures.FOREST, 7],
  [fixtures.MOUNTAIN, 5],
  [fixtures.TEST_GRAVE_CALL, 2],
  [fixtures.TEST_WAYFINDER, 2],
  [fixtures.TEST_CULLING, 2],
  [fixtures.TEST_BRAIN_DRAIN, 2],
  [fixtures.TEST_RITES, 2],
  [fixtures.TEST_ALTAR_KNIGHT, 2],
  [fixtures.TEST_PLUNDERER, 2],
  [fixtures.TEST_SAC_WATCHER, 1],
  [fixtures.TEST_LARVA, 2],
  [fixtures.TEST_COURTIER, 1],
  [fixtures.TEST_SAGE, 1],
  [fixtures.TEST_TREASURE_MAKER, 1],
]);

/** Both fixtures with a targeted "dies" trigger, plus enough mana to cast them. */
const TRIGGERED_DECK = fixtures.deck([
  [fixtures.MOUNTAIN, 10],
  [fixtures.SWAMP, 10],
  [fixtures.TEST_AVENGER, 10],
  [fixtures.TEST_TRAPPER, 10],
]);

describe('LinearBot', () => {
  it('two linear bots finish a game, and the same seed replays identically', async () => {
    const play = () => runGame(config(2024), [new LinearBot(0), new LinearBot(1)], { maxDecisions: 4000 });
    const a = await play();
    const b = await play();
    expect(a.state.over).not.toBeNull();
    expect(a.state.over!.winner).not.toBeNull();
    expect(a.state.turn.number).toBeLessThan(40);
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
    expect(a.decisions).toBe(b.decisions);
  });

  it('a maxDecisions trip becomes a draw instead of throwing (ADR-052)', async () => {
    const r = await runGame(config(7), [new LinearBot(0), new LinearBot(1)], { maxDecisions: 20 });
    expect(r.state.over).toEqual({ winner: null });
    expect(r.decisions).toBeLessThanOrEqual(21);
  });

  it('a cautious bot and an aggressive bot both play legal games across seeds', async () => {
    for (const seed of [1, 2, 3]) {
      const r = await runGame(config(seed, fixtures.WHITE_WEENIE, fixtures.RED_AGGRO), [new LinearBot(0, { cautious: true }), new LinearBot(1)], {
        maxDecisions: 4000,
      });
      expect(r.state.over).not.toBeNull();
    }
  });

  it('actually uses activated abilities, not just spells', async () => {
    const activated: GameEvent[] = [];
    await runGame(config(5, ACTIVATED_DECK, ACTIVATED_DECK), [new LinearBot(0), new LinearBot(1)], {
      maxDecisions: 4000,
      onStep: (s) => {
        if (s.event.type === 'abilityActivated') activated.push(s.event);
      },
    });
    // Test Reclaimer (sacrifice: draw) and Test Tinkerer ({1},{T}: draw) both need
    // no target and no board state to be worth firing — a linear bot with either
    // in play should use it rather than let it sit inert.
    expect(activated.length).toBeGreaterThan(0);
  });

  describe('a repeatable {T} ability with nothing worth killing', () => {
    /** Pinger for seat 0, a 2/2 for seat 1 — 1 damage never kills it, so hasGoodTarget says no. */
    const boardedPinger = () => {
      const r = start(twoPlayerConfig(fixtures.deck([[fixtures.TEST_PINGER, 40]]), fixtures.deck([[fixtures.TEST_BEAR, 40]])));
      let s = r.state;
      const put = (seat: Seat, name: string) => {
        const z = s.zones[seat]!;
        const id = [...z.hand, ...z.library].find((o) => objectView(s, o).name === name)!;
        s = act(s, { type: 'manual.moveCard', seat, objectId: id, to: 'battlefield' }).state;
      };
      put(0, 'Test Pinger');
      put(1, 'Test Bear');
      return s;
    };

    /** Seat 0's own priority on a later turn, so summoning sickness has cleared. */
    const at = (s: GameState, step: 'main1' | 'main2') => {
      const from = s.turn.number;
      return passUntil(
        s,
        (x) =>
          x.turn.active === 0 && x.turn.number > from && x.turn.step === step && x.pending?.kind === 'priority' && x.pending.seat === 0 && x.stack.length === 0,
      );
    };

    it('holds it before combat, when the source could still attack', async () => {
      const s = at(boardedPinger(), 'main1');
      const choice = await new LinearBot(0).decide(project(s, 0), s.pending!);
      expect(choice.kind).toBe('pass');
    });

    it('fires it after combat, where tapping costs nothing — even if all it can hit is a face', async () => {
      const s = at(boardedPinger(), 'main2');
      const choice = await new LinearBot(0).decide(project(s, 0), s.pending!);
      expect(choice.kind).toBe('activate');
    });
  });
});

describe('RandomController (fuzzer)', () => {
  it('never produces an illegal choice over several seeds', async () => {
    for (const seed of [10, 11, 12, 13, 14]) {
      const r = await runGame(config(seed, fixtures.WHITE_WEENIE, fixtures.GREEN_STOMPY), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      // either someone won, or the safety valve parked a draw (ADR-052)
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
  });

  it('never produces an illegal choice with activated and mana abilities on the board', async () => {
    // regression: a `kind: 'activate'` priority option used to fall through this
    // controller's else-branch and come back as an illegal `cast` choice.
    for (const seed of [20, 21, 22]) {
      const r = await runGame(config(seed, ACTIVATED_DECK, ACTIVATED_DECK), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
  });

  it('never produces an illegal choice with targeted triggers queuing up on the board', async () => {
    for (const seed of [30, 31, 32]) {
      const r = await runGame(config(seed, TRIGGERED_DECK, TRIGGERED_DECK), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
  });

  it('never produces an illegal choice with the lands of a real Commander deck (ADR-028)', async () => {
    let asked = 0;
    const counting = (inner: RandomController): PlayerController => ({
      decide: (view, req) => {
        if (req.kind === 'enterUntapped') asked++;
        return inner.decide(view, req);
      },
    });
    for (const seed of [50, 51, 52] as const) {
      const r = await runGame(config(seed, LAND_DECK, LAND_DECK), [counting(new RandomController(seed)), counting(new RandomController(seed + 100))], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
    expect(asked).toBeGreaterThan(0); // the shock lands and snarls really did ask
  });

  it('answers library sessions (ADR-029) with legal choices, from both controllers', () => {
    for (const seed of [60, 61, 62, 63, 64]) {
      for (const open of [{ type: 'manual.searchLibrary' } as const, { type: 'manual.lookTop', count: 5 } as const]) {
        const r = start(twoPlayerConfig(fixtures.GREEN_STOMPY, fixtures.RED_AGGRO, { seed }));
        let s = act(r.state, { ...open, seat: 0 }).state;
        for (const bot of [new RandomController(seed), new LinearBot(0)]) {
          const req = s.pending!;
          const choice = bot.decide(project(s, 0), req as never);
          const next = act(s, { type: 'decide', seat: 0, decisionId: req.id, choice });
          expect(next.state.pending?.kind).toBe('priority');
          s = act(next.state, { ...open, seat: 0 }).state;
        }
      }
    }
  });

  it('never produces an illegal choice with resolutions that stop to ask, costs and Treasures (ADR-030)', async () => {
    const seen = new Set<string>();
    const counting = (inner: PlayerController): PlayerController => ({
      decide: (view, req) => {
        seen.add(req.kind);
        return inner.decide(view, req);
      },
    });
    for (const seed of [70, 71, 72, 73]) {
      const r = await runGame(config(seed, PRIMITIVES_DECK, PRIMITIVES_DECK), [counting(new RandomController(seed, 0.1)), counting(new LinearBot(1))], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
    expect([...seen]).toEqual(expect.arrayContaining(['librarySearch', 'chooseObjects']));
  });

  it('never produces an illegal choice casting modal spells (ADR-042)', async () => {
    const seen = new Set<string>();
    const counting = (inner: PlayerController): PlayerController => ({
      decide: (view, req) => {
        seen.add(req.kind);
        return inner.decide(view, req);
      },
    });
    for (const seed of [80, 81, 82, 83]) {
      const r = await runGame(config(seed, MODAL_DECK, MODAL_DECK), [counting(new RandomController(seed, 0.1)), counting(new LinearBot(1))], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3000);
    }
    expect([...seen]).toEqual(expect.arrayContaining(['chooseModes']));
  });

  it('never produces an illegal choice paying with multi-mana, colorless and any-color sources', async () => {
    for (const seed of [40, 41, 42] as const) {
      const r = await runGame(config(seed, MANA_DECK, MANA_DECK), [new RandomController(seed), new RandomController(seed + 100)], {
        maxDecisions: 3000,
      });
      expect(r.decisions).toBeLessThanOrEqual(3001);
    }
  });
});

describe('LinearBot and free repeatable abilities', () => {
  it('does not move an Equipment with a free equip back and forth forever', () => {
    const blade = fixtures.TEST_BLADE;
    const face = blade.faces[0]!;
    const FREE_BLADE = {
      ...blade,
      oracleId: 'test-free-blade',
      name: 'Test Free Blade',
      faces: [{ ...face, name: 'Test Free Blade', script: { abilities: face.script!.abilities.map((a) => (a.kind === 'activated' ? { ...a, cost: { mana: '{0}' } } : a)) } }],
    };
    const r = start(
      twoPlayerConfig(fixtures.deck([[FREE_BLADE, 1], [fixtures.TEST_BEAR, 2], [fixtures.FOREST, 37]]), fixtures.deck([[fixtures.MOUNTAIN, 40]]), {
        defs: [...fixtures.ALL_FIXTURES, FREE_BLADE],
      }),
    );
    let s = passUntil(r.state, (x) => x.turn.active === 0 && x.turn.step === 'main1' && x.pending?.kind === 'priority');
    for (const name of ['Test Free Blade', 'Test Bear', 'Test Bear']) {
      const id = [...s.zones[0]!.hand, ...s.zones[0]!.library].find((o) => objectView(s, o).name === name)!;
      s = act(fixtures.showTo(s, 0, id), { type: 'manual.moveCard', seat: 0, objectId: id, to: 'battlefield' }).state;
    }
    const bot = new LinearBot(0);
    let activations = 0;
    for (let i = 0; i < 60 && s.turn.step === 'main1'; i++) {
      const req = s.pending!;
      const choice = req.seat === 0 ? bot.decide(project(s, 0), req) : ({ kind: 'pass' } as const);
      if (choice.kind === 'activate') activations++;
      s = act(s, { type: 'decide', seat: req.seat, decisionId: req.id, choice }).state;
    }
    expect(activations).toBe(1);
  });
});
