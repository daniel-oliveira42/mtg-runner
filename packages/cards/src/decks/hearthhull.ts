/**
 * Hearthhull, the Worldseed — the friend's lands-matter deck (F6). Station is
 * a rule now (ADR-041): tap another creature as a cost, charge counters equal
 * to its power, and a Spacecraft that becomes a creature at its threshold.
 * What stays with the table: extra mana (Lotus Cobra, Evendo Brushrazer), land
 * replacement effects ("lands enter untapped"), casting permanents from the
 * graveyard with conditions, devour, ward and modal spells. Playing lands from
 * your own graveyard needs no rule: the table already allows it (ADR-027).
 */
import type { Ability, Condition, Effect, Selector, TokenSpec } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { BASIC_LAND, TREASURE_TOKEN, draw, etb, make, manual, s, spell, token } from './shared';

const creature: Selector = { types: ['Creature'] };
const creatureYouControl: Selector = { types: ['Creature'], controller: 'you' };
const landYouControl: Selector = { types: ['Land'], controller: 'you' };

/** "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery.)" */
const STATION: Ability = {
  kind: 'activated',
  cost: { tapOther: { what: creatureYouControl, count: 1 } },
  timing: 'sorcery',
  effect: { op: 'addCounters', what: 'self', counter: 'charge', count: { powerOf: 'chosen' } },
};
const charged = (n: number): Condition => ({ kind: 'compare', left: { countersOn: 'self', counter: 'charge' }, op: '>=', right: n });
const landfall = (effect: Effect, extra: Partial<Extract<Ability, { kind: 'triggered' }>> = {}): Ability => ({
  kind: 'triggered',
  trigger: { on: 'entersBattlefield', which: landYouControl },
  effect,
  ...extra,
});
const youSacrificeLand = (effect: Effect): Ability => ({ kind: 'triggered', trigger: { on: 'sacrificed', which: landYouControl }, effect });
const searchBasics = (count: number, tapped: boolean, filter: Selector = BASIC_LAND): Effect => ({ op: 'searchLibrary', filter, count, to: 'battlefield', ...(tapped ? { tapped: true } : {}) });
/** the Streets of New Capenna sac-lands: "When this land enters, sacrifice it. When you do, search … tapped, then shuffle and you gain 1 life." */
const familyLand = (basics: string[]): Ability[] => [
  etb({
    op: 'sequence',
    effects: [
      { op: 'sacrifice', player: 'controller', what: { isSelf: true }, count: 1 },
      searchBasics(1, true, { types: ['Land'], supertypes: ['Basic'], subtypes: basics }),
      { op: 'gainLife', player: 'controller', amount: 1 },
    ],
  }),
];

const BEAST = token('Beast', ['G'], [4, 4], ['Beast']);
const ELEMENTAL_RG = token('Elemental', ['R', 'G'], [5, 5], ['Elemental']);
const ELEMENTAL_G = token('Elemental', ['G'], [5, 3], ['Elemental']);
const INSECT_FLYING = token('Insect', ['B'], [1, 1], ['Insect'], ['flying']);
const FOOD: TokenSpec = {
  ...token('Food', [], null, ['Food'], [], ['Artifact']),
  script: s([{ kind: 'activated', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, effect: { op: 'gainLife', player: 'controller', amount: 3 } }]),
};
const LANDER: TokenSpec = {
  ...token('Lander', [], null, ['Lander'], [], ['Artifact']),
  script: s([{ kind: 'activated', cost: { mana: '{2}', tap: true, sacrificeSelf: true }, effect: searchBasics(1, true) }]),
};
const PEST: TokenSpec = {
  ...token('Pest', ['B', 'G'], [1, 1], ['Pest']),
  script: s([{ kind: 'triggered', trigger: { on: 'dies', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 1 } }]),
};
const tapChosen: Effect = { op: 'tap', what: 'chosen' };

export const HEARTHHULL_SCRIPTS: Record<string, ScriptEntry> = {
  'Hearthhull, the Worldseed': {
    oracleText:
      "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 8+.)\n2+ | {1}, {T}, Sacrifice a land: Draw two cards. You may play an additional land this turn.\n8+ | Flying, vigilance, haste\nWhenever you sacrifice a land, each opponent loses 2 life.",
    script: s([
      STATION,
      { kind: 'static', applies: { isSelf: true }, addTypes: ['Creature'], keywords: ['flying', 'vigilance', 'haste'], condition: charged(8) },
      {
        kind: 'activated',
        cost: { mana: '{1}', tap: true, sacrifice: { what: landYouControl, count: 1 } },
        requires: charged(2),
        effect: { op: 'sequence', effects: [draw(2), { op: 'extraLandThisTurn', count: 1 }] },
      },
      youSacrificeLand({ op: 'loseLife', player: 'opponents', amount: 2 }),
    ]),
  },

  // --- Artifacts and lands -------------------------------------------------

  'Exploration Broodship': {
    oracleText:
      "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 8+.)\n3+ | You may play an additional land on each of your turns.\n8+ | Flying\nOnce during each of your turns, you may cast a permanent spell from your graveyard by sacrificing a land in addition to paying its other costs.",
    script: s(
      [
        STATION,
        { kind: 'extraLandDrop', count: 1, condition: charged(3) },
        { kind: 'static', applies: { isSelf: true }, addTypes: ['Creature'], keywords: ['flying'], condition: charged(8) },
      ],
      { manualText: ['Com 8+: uma vez em cada turno seu, conjure uma mágica de permanente do cemitério sacrificando um terreno além dos outros custos (manual).'] },
    ),
  },

  'Zuran Orb': {
    oracleText: 'Sacrifice a land: You gain 2 life.',
    script: s([{ kind: 'activated', cost: { sacrifice: { what: landYouControl, count: 1 } }, effect: { op: 'gainLife', player: 'controller', amount: 2 } }]),
  },

  'Cabaretti Courtyard': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Mountain, Forest, or Plains card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: s(familyLand(['Mountain', 'Forest', 'Plains'])),
  },

  'Maestros Theater': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: s(familyLand(['Island', 'Swamp', 'Mountain'])),
  },

  'Riveteers Overlook': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Swamp, Mountain, or Forest card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: s(familyLand(['Swamp', 'Mountain', 'Forest'])),
  },

  // --- Creatures -----------------------------------------------------------

  'Augur of Autumn': {
    oracleText:
      'You may look at the top card of your library any time.\nYou may play lands from the top of your library.\nCoven — As long as you control three or more creatures with different powers, you may cast creature spells from the top of your library.',
    script: s([{ kind: 'playLandsFromTop' }], {
      manualText: ['Olhe o topo do grimório a qualquer momento (manual).', 'Coven: com três criaturas de poderes diferentes, conjure criaturas do topo (manual).'],
      assists: [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 1 }] }],
    }),
  },

  'Azusa, Lost but Seeking': {
    oracleText: 'You may play two additional lands on each of your turns.',
    script: s([{ kind: 'extraLandDrop', count: 2 }]),
  },

  'Baloth Prime': {
    oracleText:
      'This creature enters tapped with six stun counters on it. (If a permanent with a stun counter would become untapped, remove one from it instead.)\nWhenever you sacrifice a land, create a tapped 4/4 green Beast creature token and untap this creature.\n{4}, Sacrifice a land: You gain 2 life.',
    script: s([
      { kind: 'entersTapped' },
      { kind: 'entersWithCounters', counter: 'stun', count: 6 },
      youSacrificeLand({ op: 'sequence', effects: [make(BEAST), tapChosen, { op: 'untap', what: 'self' }] }),
      { kind: 'activated', cost: { mana: '{4}', sacrifice: { what: landYouControl, count: 1 } }, effect: { op: 'gainLife', player: 'controller', amount: 2 } },
    ]),
  },

  'Evendo Brushrazer': {
    oracleText:
      "Whenever you sacrifice a nontoken permanent, exile the top card of your library.\nDuring your turn, as long as you've sacrificed a nontoken permanent this turn, you may play cards exiled with this creature.\n{T}, Sacrifice a land: Add {R}{R}.",
    script: s([{ kind: 'triggered', trigger: { on: 'sacrificed', which: { controller: 'you', token: false } }, effect: { op: 'exileTop', player: 'controller', count: 1 } }], {
      manualText: [
        'No seu turno, tendo sacrificado um permanente não-ficha, jogue os cards exilados com esta criatura (manual).',
        '{T}, sacrifique um terreno: adicione {R}{R} — a mesa não tem reserva de mana (manual).',
      ],
    }),
  },

  'Famished Worldsire': {
    oracleText:
      "Ward {3}\nDevour land 3 (As this creature enters, you may sacrifice any number of lands. It enters with three times that many +1/+1 counters on it.)\nWhen this creature enters, look at the top X cards of your library, where X is this creature's power. Put any number of land cards from among them onto the battlefield tapped, then shuffle.",
    note: 'a 0/0 whose counters come as it enters: a trigger would be too late, so devour stays with the table',
    script: manual(
      [
        'Guarda {3}.',
        'Devorar terreno 3: ao entrar, sacrifique quantos terrenos quiser; entra com três marcadores +1/+1 por terreno.',
        'Ao entrar: olhe os X do topo (X = poder), ponha quantos terrenos quiser no campo virados e embaralhe.',
      ],
      [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 10 }] }],
    ),
  },

  'God-Eternal Bontu': {
    oracleText:
      "Menace\nWhen God-Eternal Bontu enters, sacrifice any number of other permanents, then draw that many cards.\nWhen God-Eternal Bontu dies or is put into exile from the battlefield, you may put it into its owner's library third from the top.",
    script: s([etb({ op: 'sequence', effects: [{ op: 'sacrifice', player: 'controller', what: { controller: 'you', excludeSelf: true }, count: 99, upTo: true }, draw('chosenCount')] })], {
      manualText: ['Morrendo ou exilada do campo: pode voltar ao grimório do dono como terceiro card do topo (manual).'],
    }),
  },

  'Horizon Explorer': {
    oracleText:
      'Lands you control enter untapped.\nWhenever you attack a player, create a Lander token. (It\'s an artifact with "{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.")',
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: { oneOrMore: creatureYouControl } }, effect: make(LANDER) }], {
      manualText: ['Seus terrenos entram desvirados (manual).'],
    }),
  },

  'Juri, Master of the Revue': {
    oracleText: 'Whenever you sacrifice a permanent, put a +1/+1 counter on Juri.\nWhen Juri dies, it deals damage equal to its power to any target.',
    script: s([
      { kind: 'triggered', trigger: { on: 'sacrificed', which: { controller: 'you' } }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } },
      { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 'eventAmount', to: { target: 0 } } },
    ]),
  },

  'Korvold, Fae-Cursed King': {
    oracleText: 'Flying\nWhenever Korvold enters or attacks, sacrifice another permanent.\nWhenever you sacrifice a permanent, put a +1/+1 counter on Korvold and draw a card.',
    script: s(
      (() => {
        const sacrificeAnother: Effect = { op: 'sacrifice', player: 'controller', what: { controller: 'you', excludeSelf: true }, count: 1 };
        return [
          etb(sacrificeAnother),
          { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: sacrificeAnother },
          { kind: 'triggered', trigger: { on: 'sacrificed', which: { controller: 'you' } }, effect: { op: 'sequence', effects: [{ op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 }, draw(1)] } },
        ] as Ability[];
      })(),
    ),
  },

  'Lotus Cobra': {
    oracleText: 'Landfall — Whenever a land you control enters, add one mana of any color.',
    script: s([], { manualText: ['Terreno entrando: adicione um mana de qualquer cor — a mesa não tem reserva de mana (manual).'] }),
  },

  'Mazirek, Kraul Death Priest': {
    oracleText: 'Flying\nWhenever a player sacrifices another permanent, put a +1/+1 counter on each creature you control.',
    script: s([{ kind: 'triggered', trigger: { on: 'sacrificed', which: {} }, effect: { op: 'addCounters', what: { each: creatureYouControl }, counter: '+1/+1', count: 1 } }]),
  },

  'Moraug, Fury of Akoum': {
    oracleText:
      "Each creature you control gets +1/+0 for each time it has attacked this turn.\nLandfall — Whenever a land you control enters, if it's your main phase, there's an additional combat phase after this phase. At the beginning of that combat, untap all creatures you control.",
    script: s([landfall({ op: 'extraCombat' }, { condition: { kind: 'yourMainPhase' } })], {
      manualText: ['Cada criatura sua recebe +1/+0 por vez que atacou neste turno (manual).', 'No começo desse combate adicional, desvire suas criaturas (use o atalho).'],
      assists: [{ label: 'desvirar tudo', steps: [{ do: 'untapAll' }] }],
    }),
  },

  'Omnath, Locus of Rage': {
    oracleText: 'Landfall — Whenever a land you control enters, create a 5/5 red and green Elemental creature token.\nWhenever Omnath or another Elemental you control dies, Omnath deals 3 damage to any target.',
    script: s([
      landfall(make(ELEMENTAL_RG)),
      { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } },
      { kind: 'triggered', trigger: { on: 'dies', which: { ...creatureYouControl, subtypes: ['Elemental'] } }, targets: [{ kind: 'any' }], effect: { op: 'dealDamage', amount: 3, to: { target: 0 } } },
    ]),
  },

  'Oracle of Mul Daya': {
    oracleText: 'You may play an additional land on each of your turns.\nPlay with the top card of your library revealed.\nYou may play lands from the top of your library.',
    script: s([{ kind: 'extraLandDrop', count: 1 }, { kind: 'playLandsFromTop' }], {
      manualText: ['Jogue com o card do topo do grimório revelado (manual).'],
      assists: [{ label: 'revelar o topo', steps: [{ do: 'revealTop', count: 1 }] }],
    }),
  },

  'Rampaging Baloths': {
    oracleText: 'Trample\nLandfall — Whenever a land you control enters, create a 4/4 green Beast creature token.',
    script: s([landfall(make(BEAST))]),
  },

  'Ramunap Excavator': {
    oracleText: 'You may play lands from your graveyard.',
    note: 'the table already lets a player play lands from their own graveyard (ADR-027)',
    script: s([]),
  },

  'Scouring Swarm': {
    oracleText:
      "Flying\nWhenever you sacrifice a land, create a tapped token that's a copy of this creature if seven or more land cards are in your graveyard. Otherwise, create a tapped 1/1 black Insect creature token with flying.",
    script: s([
      youSacrificeLand({
        op: 'sequence',
        effects: [
          {
            op: 'conditional',
            if: { kind: 'compare', left: { count: { zone: 'graveyard', controller: 'you', types: ['Land'] } }, op: '>=', right: 7 },
            then: { op: 'copyToken', what: 'self' },
            else: make(INSECT_FLYING),
          },
          tapChosen,
        ],
      }),
    ]),
  },

  'Soul of Windgrace': {
    oracleText:
      'Whenever Soul of Windgrace enters or attacks, you may put a land card from a graveyard onto the battlefield tapped under your control.\n{G}, Discard a land card: You gain 3 life.\n{1}{R}, Discard a land card: Draw a card.\n{2}{B}, Discard a land card: Soul of Windgrace gains indestructible until end of turn. Tap it.',
    script: s(
      (() => {
        const reclaim: Effect = {
          op: 'sequence',
          effects: [{ op: 'choose', from: { inZone: 'graveyard', of: 'each' }, filter: { types: ['Land'] }, min: 0, max: 1, to: 'battlefield', prompt: 'pôr um terreno de um cemitério no campo' }, tapChosen],
        };
        return [etb(reclaim), { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: reclaim }] as Ability[];
      })(),
      {
        manualText: [
          '{G}, descarte um card de terreno: ganhe 3 de vida (manual).',
          '{1}{R}, descarte um card de terreno: compre um card (manual).',
          '{2}{B}, descarte um card de terreno: ganha indestrutível até o fim do turno; vire-a (manual).',
        ],
      },
    ),
  },

  'Springbloom Druid': {
    oracleText: 'When this creature enters, you may sacrifice a land. If you do, search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.',
    script: s([
      etb({
        op: 'optional',
        prompt: 'Sacrificar um terreno para buscar dois básicos?',
        requires: { kind: 'compare', left: { count: landYouControl }, op: '>=', right: 1 },
        then: { op: 'sequence', effects: [{ op: 'sacrifice', player: 'controller', what: landYouControl, count: 1 }, searchBasics(2, true)] },
      }),
    ]),
  },

  'Sylvan Safekeeper': {
    oracleText: "Sacrifice a land: Target creature you control gains shroud until end of turn. (It can't be the target of spells or abilities.)",
    script: s([
      {
        kind: 'activated',
        cost: { sacrifice: { what: landYouControl, count: 1 } },
        targets: [{ kind: 'object', selector: creatureYouControl }],
        effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['shroud'] },
      },
    ]),
  },

  'Szarel, Genesis Shepherd': {
    oracleText:
      "Flying\nYou may play lands from your graveyard.\nWhenever you sacrifice another nontoken permanent during your turn, put a number of +1/+1 counters equal to Szarel's power on up to one other target creature.",
    note: 'playing lands from the graveyard is already allowed at this table (ADR-027)',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'sacrificed', which: { controller: 'you', token: false } },
        condition: { kind: 'yourTurn' },
        targets: [{ kind: 'object', selector: { ...creature, excludeSelf: true } }],
        effect: { op: 'addCounters', what: { target: 0 }, counter: '+1/+1', count: { powerOf: 'self' } },
      },
    ]),
  },

  'Tannuk, Memorial Ensign': {
    oracleText: 'Landfall — Whenever a land you control enters, Tannuk deals 1 damage to each opponent. If this is the second time this ability has resolved this turn, draw a card.',
    script: s([
      landfall({
        op: 'sequence',
        effects: [{ op: 'dealDamage', amount: 1, to: 'opponents' }, { op: 'conditional', if: { kind: 'compare', left: 'resolvedThisTurn', op: '==', right: 2 }, then: draw(1) }],
      }),
    ]),
  },

  'The Gitrog Monster': {
    oracleText:
      'Deathtouch\nAt the beginning of your upkeep, sacrifice The Gitrog Monster unless you sacrifice a land.\nYou may play an additional land on each of your turns.\nWhenever one or more land cards are put into your graveyard from anywhere, draw a card.',
    note: 'draws once per land card, not once per batch: milling or discarding several lands at once overdraws',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfUpkeep', whose: 'you' },
        effect: {
          op: 'optional',
          prompt: 'Sacrificar um terreno? (Não = sacrificar The Gitrog Monster)',
          requires: { kind: 'compare', left: { count: landYouControl }, op: '>=', right: 1 },
          then: { op: 'sacrifice', player: 'controller', what: landYouControl, count: 1 },
          else: { op: 'sacrifice', player: 'controller', what: { isSelf: true }, count: 1 },
        },
      },
      { kind: 'extraLandDrop', count: 1 },
      { kind: 'triggered', trigger: { on: 'putIntoGraveyard', which: { types: ['Land'], controller: 'you' } }, effect: draw(1) },
    ]),
  },

  'Tireless Provisioner': {
    oracleText:
      'Landfall — Whenever a land you control enters, create a Food token or a Treasure token. (Food is an artifact with "{2}, {T}, Sacrifice this token: You gain 3 life." Treasure is an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s([landfall({ op: 'optional', prompt: 'Criar um Tesouro? (Não = Comida)', then: make(TREASURE_TOKEN), else: make(FOOD) })]),
  },

  'Titania, Protector of Argoth': {
    oracleText:
      'When Titania enters, return target land card from your graveyard to the battlefield.\nWhenever a land you control is put into a graveyard from the battlefield, create a 5/3 green Elemental creature token.',
    script: s([
      etb({ op: 'move', what: { target: 0 }, to: 'battlefield' }, { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Land'] } }] }),
      { kind: 'triggered', trigger: { on: 'dies', which: landYouControl }, effect: make(ELEMENTAL_G) },
    ]),
  },

  // --- Enchantments --------------------------------------------------------

  Exploration: {
    oracleText: 'You may play an additional land on each of your turns.',
    script: s([{ kind: 'extraLandDrop', count: 1 }]),
  },

  Spelunking: {
    oracleText:
      'When this enchantment enters, draw a card, then you may put a land card from your hand onto the battlefield. If you put a Cave onto the battlefield this way, you gain 4 life.\nLands you control enter untapped.',
    script: s(
      [
        etb({
          op: 'sequence',
          effects: [
            draw(1),
            { op: 'choose', from: { inZone: 'hand', of: 'controller' }, filter: { types: ['Land'] }, min: 0, max: 1, to: 'battlefield', prompt: 'pôr um terreno da mão no campo' },
            { op: 'conditional', if: { kind: 'chosenIs', selector: { subtypes: ['Cave'] } }, then: { op: 'gainLife', player: 'controller', amount: 4 } },
          ],
        }),
      ],
      { manualText: ['Seus terrenos entram desvirados (manual).'] },
    ),
  },

  'Valakut Exploration': {
    oracleText:
      "Landfall — Whenever a land you control enters, exile the top card of your library. You may play that card for as long as it remains exiled.\nAt the beginning of your end step, if there are cards exiled with this enchantment, put them into their owner's graveyard, then this enchantment deals that much damage to each opponent.",
    script: s([landfall({ op: 'exileTop', player: 'controller', count: 1, mayPlay: 'always' })], {
      manualText: ['No seu passo final: os cards exilados com este encantamento vão para o cemitério e ele causa esse tanto de dano a cada oponente (manual).'],
    }),
  },

  'Walk-In Closet': {
    oracleText: 'You may play lands from your graveyard.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)',
    note: 'playing lands from the graveyard is already allowed at this table (ADR-027)',
    script: s([], {
      manualText: ['Porta Forgotten Cellar {3}{G}{G}: ao destrancar, conjure mágicas do cemitério neste turno, e o que iria para o cemitério é exilado (manual).'],
      assists: [{ label: 'destrancar porta', steps: [{ do: 'counters', counter: 'unlocked', delta: 1 }] }],
    }),
    back: {
      oracleText:
        'When you unlock this door, you may cast spells from your graveyard this turn, and if a card would be put into your graveyard from anywhere this turn, exile it instead.\n(You may cast either half. That door unlocks on the battlefield. As a sorcery, you may pay the mana cost of a locked door to unlock it.)',
      script: s([], { manualText: ['Ao destrancar: conjure mágicas do cemitério neste turno; o que iria para o seu cemitério é exilado (manual).'] }),
    },
  },

  // --- Instants and sorceries ---------------------------------------------

  'Crop Rotation': {
    oracleText: 'As an additional cost to cast this spell, sacrifice a land.\nSearch your library for a land card, put that card onto the battlefield, then shuffle.',
    script: s([spell({ op: 'searchLibrary', filter: { types: ['Land'] }, count: 1, to: 'battlefield' }, { cost: { sacrifice: { what: landYouControl, count: 1 } } })]),
  },

  Harrow: {
    oracleText: 'As an additional cost to cast this spell, sacrifice a land.\nSearch your library for up to two basic land cards, put them onto the battlefield, then shuffle.',
    script: s([spell(searchBasics(2, false), { cost: { sacrifice: { what: landYouControl, count: 1 } } })]),
  },

  'Infernal Grasp': {
    oracleText: 'Destroy target creature. You lose 2 life.',
    script: s([spell({ op: 'sequence', effects: [{ op: 'destroy', what: { target: 0 } }, { op: 'loseLife', player: 'controller', amount: 2 }] }, { targets: [{ kind: 'object', selector: creature }] })]),
  },

  'Roiling Regrowth': {
    oracleText: 'Sacrifice a land. Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.',
    script: s([spell({ op: 'sequence', effects: [{ op: 'sacrifice', player: 'controller', what: landYouControl, count: 1 }, searchBasics(2, true)] })]),
  },

  'Tear Asunder': {
    oracleText: 'Kicker {1}{B} (You may pay an additional {1}{B} as you cast this spell.)\nExile target artifact or enchantment. If this spell was kicked, exile target nonland permanent instead.',
    script: s([spell({ op: 'exile', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Artifact', 'Enchantment'] } }] })], {
      manualText: ['Reforço {1}{B}: pagando o reforço, exile qualquer permanente não-terreno alvo (manual).'],
    }),
  },

  Farseek: {
    oracleText: 'Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle.',
    script: s([spell({ op: 'searchLibrary', filter: { types: ['Land'], subtypes: ['Plains', 'Island', 'Swamp', 'Mountain'] }, count: 1, to: 'battlefield', tapped: true })]),
  },

  "Night's Whisper": {
    oracleText: 'You draw two cards and lose 2 life.',
    script: s([spell({ op: 'sequence', effects: [draw(2), { op: 'loseLife', player: 'controller', amount: 2 }] })]),
  },

  'Pest Infestation': {
    oracleText: 'Destroy up to X target artifacts and/or enchantments. Create twice X 1/1 black and green Pest creature tokens with "When this token dies, you gain 1 life."',
    script: s([spell(make(PEST, { product: ['x', 2] }))], { manualText: ['Destrua até X artefatos e/ou encantamentos alvo (manual).'] }),
  },

  'Planetary Annihilation': {
    oracleText: 'Each player chooses six lands they control, then sacrifices the rest. Planetary Annihilation deals 6 damage to each creature.',
    script: s([spell({ op: 'dealDamage', amount: 6, to: { each: creature } })], {
      manualText: ['Antes do dano: cada jogador escolhe seis terrenos que controla e sacrifica o resto (manual).'],
    }),
  },

  Scapeshift: {
    oracleText: 'Sacrifice any number of lands. Search your library for up to that many land cards, put them onto the battlefield tapped, then shuffle.',
    script: s([
      spell({
        op: 'sequence',
        effects: [
          { op: 'sacrifice', player: 'controller', what: landYouControl, count: 99, upTo: true },
          { op: 'searchLibrary', filter: { types: ['Land'] }, count: 'chosenCount', to: 'battlefield', tapped: true },
        ],
      }),
    ]),
  },

  'Skyshroud Claim': {
    oracleText: 'Search your library for up to two Forest cards, put them onto the battlefield, then shuffle.',
    script: s([spell({ op: 'searchLibrary', filter: { subtypes: ['Forest'] }, count: 2, to: 'battlefield' })]),
  },

  'Splendid Reclamation': {
    oracleText: 'Return all land cards from your graveyard to the battlefield tapped.',
    script: s([spell({ op: 'move', what: { inZone: 'graveyard', of: 'controller', filter: { types: ['Land'] } }, to: 'battlefield', tapped: true })]),
  },

  "Worldsoul's Rage": {
    oracleText: "Worldsoul's Rage deals X damage to any target. Put up to X land cards from your hand and/or graveyard onto the battlefield tapped.",
    script: s([spell({ op: 'dealDamage', amount: 'x', to: { target: 0 } }, { targets: [{ kind: 'any' }] })], {
      manualText: ['Ponha até X cards de terreno da mão e/ou do cemitério no campo virados (manual).'],
    }),
  },
};

