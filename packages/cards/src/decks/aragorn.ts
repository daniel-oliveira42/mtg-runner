/**
 * Aragorn, King of Gondor — the friend's Humans-and-monarch deck (F6). The
 * monarch is a rule already (ADR-030); the Courts and the Gondor cards read
 * it. What stays with the table: "choose a creature type" (Door of Destinies,
 * Herald's Horn, Vanquisher's Banner), Sagas, Auras, ward, phasing, goad,
 * control changes and delayed triggers. Modal spells are a rule (ADR-042).
 */
import type { Ability, Color, Effect, Selector, TokenSpec } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { draw, etb, make, manual, modal, mode, s, spell, token } from './shared';

const creature: Selector = { types: ['Creature'] };
const creatureYouControl: Selector = { types: ['Creature'], controller: 'you' };
const humanYouControl: Selector = { types: ['Creature'], subtypes: ['Human'], controller: 'you' };
const becomeMonarch: Effect = { op: 'designate', designation: 'monarch', player: 'controller' };
const upkeep = (effect: Effect, extra: Partial<Extract<Ability, { kind: 'triggered' }>> = {}): Ability => ({
  kind: 'triggered',
  trigger: { on: 'beginningOfUpkeep', whose: 'you' },
  effect,
  ...extra,
});
/** "Whenever this or another Human you control enters" */
const humanEnters = (effect: Effect, extra: Partial<Extract<Ability, { kind: 'triggered' }>> = {}): Ability => ({
  kind: 'triggered',
  trigger: { on: 'entersBattlefield', which: humanYouControl },
  effect,
  ...extra,
});
const ifMonarch = (then: Effect, otherwise?: Effect): Effect => ({ op: 'conditional', if: { kind: 'isMonarch' }, then, ...(otherwise ? { else: otherwise } : {}) });
const talisman = (colors: [Color, Color]): Ability[] => [
  { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] },
  { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: colors }], sideEffect: { op: 'dealDamage', amount: 1, to: 'controller' } },
];

const HUMAN_SOLDIER = token('Human Soldier', ['W'], [1, 1], ['Human', 'Soldier']);
const HUMAN = token('Human', ['W'], [1, 1], ['Human']);
const HUMAN_KNIGHT = token('Human Knight', ['R'], [2, 2], ['Human', 'Knight'], ['trample', 'haste']);
const KNIGHT = token('Knight', ['R'], [3, 1], ['Knight']);
const SPIRIT = token('Spirit', ['W'], [1, 1], ['Spirit'], ['flying']);
const ANGEL = token('Angel', ['W'], [4, 4], ['Angel'], ['flying']);
const ELEPHANT: TokenSpec = token('Elephant', ['G'], [3, 3], ['Elephant']);
const BOROMIR_LOOK: Effect = { op: 'dig', count: 6, filter: { anyOf: [{ subtypes: ['Human'] }, { types: ['Artifact'] }] }, max: 1, to: 'hand', rest: 'bottom' };

export const ARAGORN_SCRIPTS: Record<string, ScriptEntry> = {
  'Aragorn, King of Gondor': {
    oracleText:
      "Vigilance, lifelink\nWhen Aragorn enters, you become the monarch.\nWhenever Aragorn attacks, up to one target creature can't block this turn. If you're the monarch, creatures can't block this turn.",
    note: 'the monarch half is its own trigger, so it still happens when there is no creature to target',
    script: s([
      etb(becomeMonarch),
      {
        kind: 'triggered',
        trigger: { on: 'attacks', which: 'self' },
        targets: [{ kind: 'object', selector: creature, prompt: 'qual criatura não pode bloquear?' }],
        effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, flags: ['cantBlock'] },
      },
      { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: ifMonarch({ op: 'pump', what: { each: creature }, power: 0, toughness: 0, flags: ['cantBlock'] }) },
    ]),
  },

  // --- Artifacts -----------------------------------------------------------

  'Crown of Gondor': {
    oracleText:
      "Equipped creature gets +1/+1 for each creature you control.\nWhen a legendary creature you control enters, if there is no monarch, you become the monarch.\nEquip {4}. This ability costs {3} less to activate if you're the monarch.",
    note: 'two equip abilities stand in for the reduction: {1} offered only while you are the monarch',
    script: s([
      { kind: 'static', applies: { hostOfSelf: true }, plus: { count: creatureYouControl } },
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, supertypes: ['Legendary'] } }, condition: { kind: 'noMonarch' }, effect: becomeMonarch },
      { kind: 'activated', cost: { mana: '{4}' }, timing: 'sorcery', requires: { kind: 'not', condition: { kind: 'isMonarch' } }, targets: [{ kind: 'object', selector: creatureYouControl, prompt: 'equipar qual criatura?' }], effect: { op: 'attach', what: 'self', to: { target: 0 } } },
      { kind: 'activated', cost: { mana: '{1}' }, timing: 'sorcery', requires: { kind: 'isMonarch' }, targets: [{ kind: 'object', selector: creatureYouControl, prompt: 'equipar qual criatura?' }], effect: { op: 'attach', what: 'self', to: { target: 0 } } },
    ]),
  },

  'Door of Destinies': {
    oracleText:
      'As this artifact enters, choose a creature type.\nWhenever you cast a spell of the chosen type, put a charge counter on this artifact.\nCreatures you control of the chosen type get +1/+1 for each charge counter on this artifact.',
    script: s([], {
      manualText: ['Ao entrar, escolha um tipo de criatura. Mágica desse tipo: marcador de carga. Criaturas suas desse tipo recebem +1/+1 por marcador (manual).'],
      assists: [{ label: 'marcador de carga', steps: [{ do: 'counters', counter: 'charge', delta: 1 }] }],
    }),
  },

  "Herald's Horn": {
    oracleText:
      "As this artifact enters, choose a creature type.\nCreature spells you cast of the chosen type cost {1} less to cast.\nAt the beginning of your upkeep, look at the top card of your library. If it's a creature card of the chosen type, you may reveal it and put it into your hand.",
    script: s([], {
      manualText: ['Ao entrar, escolha um tipo de criatura: mágicas desse tipo custam {1} a menos; na manutenção, olhe o topo e, se for desse tipo, pode pô-lo na mão (manual).'],
      assists: [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 1 }] }],
    }),
  },

  'Horn of Gondor': {
    oracleText: 'When Horn of Gondor enters, create a 1/1 white Human Soldier creature token.\n{3}, {T}: Create X 1/1 white Human Soldier creature tokens, where X is the number of Humans you control.',
    script: s([etb(make(HUMAN_SOLDIER)), { kind: 'activated', cost: { mana: '{3}', tap: true }, effect: make(HUMAN_SOLDIER, { count: humanYouControl }) }]),
  },

  'Talisman of Conviction': {
    oracleText: '{T}: Add {C}.\n{T}: Add {R} or {W}. This artifact deals 1 damage to you.',
    script: s(talisman(['R', 'W'])),
  },

  'Talisman of Creativity': {
    oracleText: '{T}: Add {C}.\n{T}: Add {U} or {R}. This artifact deals 1 damage to you.',
    script: s(talisman(['U', 'R'])),
  },

  'Talisman of Progress': {
    oracleText: '{T}: Add {C}.\n{T}: Add {W} or {U}. This artifact deals 1 damage to you.',
    script: s(talisman(['W', 'U'])),
  },

  'Thought Vessel': {
    oracleText: 'You have no maximum hand size.\n{T}: Add {C}.',
    script: s([{ kind: 'noMaxHandSize' }, { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['C'] }] }]),
  },

  "Vanquisher's Banner": {
    oracleText:
      'As this artifact enters, choose a creature type.\nCreatures you control of the chosen type get +1/+1.\nWhenever you cast a creature spell of the chosen type, draw a card.',
    script: s([], {
      manualText: ['Ao entrar, escolha um tipo de criatura: criaturas suas desse tipo recebem +1/+1 e mágicas de criatura desse tipo compram um card (manual).'],
      assists: [{ label: 'comprar 1', steps: [{ do: 'draw', count: 1 }] }],
    }),
  },

  // --- Creatures -----------------------------------------------------------

  'Adeline, Resplendent Cathar': {
    oracleText:
      "Vigilance\nAdeline's power is equal to the number of creatures you control.\nWhenever you attack, for each opponent, create a 1/1 white Human creature token that's tapped and attacking that player or a planeswalker they control.",
    note: 'the tokens attack the player, never a planeswalker',
    script: s([
      { kind: 'static', applies: { isSelf: true }, plus: { count: creatureYouControl }, plusTo: 'power' },
      { kind: 'triggered', trigger: { on: 'attacks', which: { oneOrMore: creatureYouControl } }, effect: { op: 'createToken', player: 'controller', token: HUMAN, count: 1, attacking: 'eachOpponent' } },
    ]),
  },

  'Archivist of Gondor': {
    oracleText:
      "When your commander deals combat damage to a player, if there is no monarch, you become the monarch.\nAt the beginning of the monarch's end step, that player draws a card.",
    script: s([
      { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { ...creatureYouControl, commander: true } }, condition: { kind: 'noMonarch' }, effect: becomeMonarch },
      { kind: 'triggered', trigger: { on: 'endStep', whose: 'each' }, condition: { kind: 'isMonarch', who: 'subjectPlayer' }, effect: { op: 'draw', player: 'subjectPlayer', count: 1 } },
    ]),
  },

  'Archon of Coronation': {
    oracleText:
      "Flying\nWhen this creature enters, you become the monarch.\nAs long as you're the monarch, damage doesn't cause you to lose life. (When a creature deals combat damage to you, its controller still becomes the monarch.)",
    script: s([etb(becomeMonarch)], { manualText: ['Enquanto você for o monarca, dano não faz você perder vida (manual).'] }),
  },

  'Beregond of the Guard': {
    oracleText: 'Whenever Beregond or another Human you control enters, creatures you control get +1/+1 and gain vigilance until end of turn.',
    script: s([humanEnters({ op: 'pump', what: { each: creatureYouControl }, power: 1, toughness: 1, keywords: ['vigilance'] })]),
  },

  "Boromir, Gondor's Hope": {
    oracleText:
      'Whenever Boromir enters or attacks, look at the top six cards of your library. You may reveal a Human or artifact card from among them and put it into your hand. Put the rest on the bottom of your library in a random order.',
    note: 'the rest go to the bottom in the order they were',
    script: s([etb(BOROMIR_LOOK), { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: BOROMIR_LOOK }]),
  },

  'Boromir, Warden of the Tower': {
    oracleText:
      'Vigilance\nWhenever an opponent casts a spell, if no mana was spent to cast it, counter that spell.\nSacrifice Boromir: Creatures you control gain indestructible until end of turn. The Ring tempts you.',
    script: s([{ kind: 'activated', cost: { sacrificeSelf: true }, effect: { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['indestructible'] } }], {
      manualText: ['Oponente conjurando mágica sem gastar mana: anule-a (manual).', 'O Anel tenta você (manual).'],
    }),
  },

  'Champions of Minas Tirith': {
    oracleText:
      "When this creature enters, you become the monarch.\nAt the beginning of combat on each opponent's turn, if you're the monarch, that opponent may pay {X}, where X is the number of cards in their hand. If they don't, they can't attack you this combat.",
    script: s([etb(becomeMonarch)], {
      manualText: ['No começo do combate de cada oponente, se você for o monarca: ele paga {X} (X = cards na mão dele) ou não pode atacar você neste combate (manual).'],
    }),
  },

  'Combat Celebrant': {
    oracleText:
      "If this creature hasn't been exerted this turn, you may exert it as it attacks. When you do, untap all other creatures you control and after this phase, there is an additional combat phase. (An exerted creature won't untap during your next untap step.)",
    script: s([], {
      manualText: ['Ao atacar, pode exaurir: desvire suas outras criaturas e ganhe uma fase de combate adicional; exaurida não desvira no próximo desvirar (manual).'],
      assists: [
        {
          label: 'exaurir',
          steps: [{ do: 'untapAll' }, { do: 'addCombat' }, { do: 'tapSelf', tapped: true }, { do: 'modifySelf', flags: ['doesntUntap'], note: 'exaurida' }],
        },
      ],
    }),
  },

  'Coppercoat Vanguard': {
    oracleText: 'Each other Human you control gets +1/+0 and has ward {1}. (Whenever it becomes the target of a spell or ability an opponent controls, counter it unless that player pays {1}.)',
    script: s([{ kind: 'static', applies: { ...humanYouControl, excludeSelf: true }, power: 1 }], { manualText: ['Seus outros Humanos têm guarda {1} (manual).'] }),
  },

  'Erkenbrand, Lord of Westfold': {
    oracleText: 'Whenever Erkenbrand or another Human you control enters, creatures you control get +1/+0 until end of turn.',
    script: s([humanEnters({ op: 'pump', what: { each: creatureYouControl }, power: 1, toughness: 0 })]),
  },

  'Faramir, Prince of Ithilien': {
    oracleText:
      "At the beginning of your end step, choose an opponent. At the beginning of that player's next end step, you draw a card if they didn't attack you that turn. Otherwise, create three 1/1 white Human Soldier creature tokens.",
    script: s([], {
      manualText: ['No seu passo final, escolha um oponente. No próximo passo final dele: se ele não atacou você, compre um card; senão, crie três Soldados Humanos 1/1 (manual).'],
      assists: [
        { label: 'comprar 1', steps: [{ do: 'draw', count: 1 }] },
        { label: '3 Soldados', steps: [{ do: 'createToken', token: HUMAN_SOLDIER, count: 3 }] },
      ],
    }),
  },

  'Faramir, Steward of Gondor': {
    oracleText:
      "Whenever a legendary creature you control with mana value 4 or greater enters, you become the monarch.\nAt the beginning of your end step, if you're the monarch, create two 1/1 white Human Soldier creature tokens.",
    script: s([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, supertypes: ['Legendary'], minManaValue: 4 } }, effect: becomeMonarch },
      { kind: 'triggered', trigger: { on: 'endStep', whose: 'you' }, condition: { kind: 'isMonarch' }, effect: make(HUMAN_SOLDIER, 2) },
    ]),
  },

  'Frontier Warmonger': {
    oracleText: 'Whenever one or more creatures attack one of your opponents or a planeswalker they control, those creatures gain menace until end of turn.',
    note: "reads your own attackers: another player's creatures attacking your opponents are the table's",
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: creatureYouControl }, effect: { op: 'pump', what: 'subject', power: 0, toughness: 0, keywords: ['menace'] } }]),
  },

  'Frontline Medic': {
    oracleText:
      'Battalion — Whenever this creature and at least two other creatures attack, creatures you control gain indestructible until end of turn.\nSacrifice this creature: Counter target spell with {X} in its mana cost unless its controller pays {3}.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: 'self' },
          condition: { kind: 'compare', left: { count: { ...creatureYouControl, attacking: true } }, op: '>=', right: 3 },
          effect: { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['indestructible'] },
        },
      ],
      { manualText: ['Sacrifique: anule uma mágica com {X} no custo, a menos que o controlador pague {3} (manual).'] },
    ),
  },

  'Gilraen, Dúnedain Protector': {
    oracleText:
      "{2}, {T}: Exile another target creature you control. You may return that card to the battlefield under its owner's control. If you don't, at the beginning of the next end step, return that card to the battlefield under its owner's control with a vigilance counter and a lifelink counter on it.",
    script: s(
      [
        {
          kind: 'activated',
          cost: { mana: '{2}', tap: true },
          targets: [{ kind: 'object', selector: { ...creatureYouControl, excludeSelf: true } }],
          effect: {
            op: 'sequence',
            effects: [
              { op: 'move', what: { target: 0 }, to: 'exile' },
              { op: 'optional', prompt: 'Devolver agora? (Não = volta no próximo passo final com vigilância e vínculo com a vida)', then: { op: 'move', what: 'chosen', to: 'battlefield' } },
            ],
          },
        },
      ],
      { manualText: ['Se não devolver agora: no próximo passo final ela volta com marcadores de vigilância e de vínculo com a vida (manual).'] },
    ),
  },

  'Lossarnach Captain': {
    oracleText: 'First strike\nWhenever this creature or another Human you control enters, tap target creature an opponent controls.\nAt the beginning of your upkeep, create a 1/1 white Human Soldier creature token.',
    script: s([
      humanEnters({ op: 'tap', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'opponent' } }] }),
      upkeep(make(HUMAN_SOLDIER)),
    ]),
  },

  'Palace Jailer': {
    oracleText: 'When this creature enters, you become the monarch.\nWhen this creature enters, exile target creature an opponent controls until an opponent becomes the monarch.',
    script: s([etb(becomeMonarch), etb({ op: 'exile', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'opponent' } }] })], {
      manualText: ['A criatura exilada volta quando um oponente se tornar o monarca (manual).'],
    }),
  },

  'Prince Imrahil the Fair': {
    oracleText: 'Whenever you draw your second card each turn, create a 1/1 white Human Soldier creature token.',
    script: s([], {
      manualText: ['Ao comprar o segundo card de cada turno, crie um Soldado Humano 1/1 (manual).'],
      assists: [{ label: 'Soldado 1/1', steps: [{ do: 'createToken', token: HUMAN_SOLDIER }] }],
    }),
  },

  'Riders of Rohan': {
    oracleText:
      "When this creature enters, create two 2/2 red Human Knight creature tokens with trample and haste.\nDash {4}{R}{W} (You may cast this spell for its dash cost. If you do, it gains haste, and it's returned from the battlefield to its owner's hand at the beginning of the next end step.)",
    script: s([etb(make(HUMAN_KNIGHT, 2))], { manualText: ['Arremeter {4}{R}{W}: ganha ímpeto e volta para a mão no próximo passo final (manual).'] }),
  },

  'Selfless Squire': {
    oracleText:
      'Flash\nWhen this creature enters, prevent all damage that would be dealt to you this turn.\nWhenever damage that would be dealt to you is prevented, put that many +1/+1 counters on this creature.',
    script: s([], { manualText: ['Ao entrar, previna todo dano que seria causado a você neste turno; ponha na criatura um marcador +1/+1 por ponto prevenido (manual).'] }),
  },

  'Théoden, King of Rohan': {
    oracleText: 'Whenever Théoden or another Human you control enters, target creature gains double strike until end of turn.',
    script: s([humanEnters({ op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['double strike'] }, { targets: [{ kind: 'object', selector: creature }] })]),
  },

  'Verge Rangers': {
    oracleText:
      'First strike\nYou may look at the top card of your library any time.\nAs long as an opponent controls more lands than you, you may play lands from the top of your library. (You can play a land this way only if you have an available land play remaining.)',
    script: s([], {
      manualText: ['Olhe o topo do grimório a qualquer momento; se um oponente controla mais terrenos, jogue terrenos do topo (manual).'],
      assists: [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 1 }] }],
    }),
  },

  'Weathered Wayfarer': {
    oracleText: '{W}, {T}: Search your library for a land card, reveal it, put it into your hand, then shuffle. Activate only if an opponent controls more lands than you.',
    script: s([
      {
        kind: 'activated',
        cost: { mana: '{W}', tap: true },
        requires: { kind: 'compare', left: { mostAmongOpponents: { types: ['Land'] } }, op: '>', right: { count: { types: ['Land'], controller: 'you' } } },
        effect: { op: 'searchLibrary', filter: { types: ['Land'] }, count: 1, to: 'hand' },
      },
    ]),
  },

  'Éomer, King of Rohan': {
    oracleText: 'Double strike\nÉomer enters with a +1/+1 counter on it for each other Human you control.\nWhen Éomer enters, target player becomes the monarch. Éomer deals damage equal to its power to any target.',
    script: s([
      { kind: 'entersWithCounters', counter: '+1/+1', count: { count: humanYouControl } },
      etb(
        { op: 'sequence', effects: [{ op: 'designate', designation: 'monarch', player: { target: 0 } }, { op: 'dealDamage', amount: { powerOf: 'self' }, to: { target: 1 } }] },
        { targets: [{ kind: 'player', who: 'any', prompt: 'quem vira o monarca?' }, { kind: 'any', prompt: 'dano em quem?' }] },
      ),
    ]),
  },

  'Éowyn, Fearless Knight': {
    oracleText:
      "Haste\nWhen Éowyn enters, exile target creature an opponent controls with greater power. Legendary creatures you control gain protection from each of that creature's colors until end of turn.",
    note: '"with greater power" is checked on resolution: a smaller target is left alone',
    script: s(
      [
        etb(
          { op: 'conditional', if: { kind: 'compare', left: { powerOf: { target: 0 } }, op: '>', right: { powerOf: 'self' } }, then: { op: 'exile', what: { target: 0 } } },
          { targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'opponent' } }] },
        ),
      ],
      { manualText: ['Suas criaturas lendárias ganham proteção contra as cores da criatura exilada até o fim do turno (manual).'] },
    ),
  },

  'Éowyn, Shieldmaiden': {
    oracleText:
      'First strike\nAt the beginning of combat on your turn, if another Human entered the battlefield under your control this turn, create two 2/2 red Human Knight creature tokens with trample and haste. Then if you control six or more Humans, draw a card.',
    note: 'a Human that entered and already left this turn does not count',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfCombat', whose: 'you' },
        condition: { kind: 'compare', left: { count: { ...humanYouControl, excludeSelf: true, enteredThisTurn: true } }, op: '>=', right: 1 },
        effect: {
          op: 'sequence',
          effects: [make(HUMAN_KNIGHT, 2), { op: 'conditional', if: { kind: 'compare', left: { count: humanYouControl }, op: '>=', right: 6 }, then: draw(1) }],
        },
      },
    ]),
  },

  // --- Enchantments --------------------------------------------------------

  'Court of Ardenvale': {
    oracleText:
      "When this enchantment enters, you become the monarch.\nAt the beginning of your upkeep, return target permanent card with mana value 3 or less from your graveyard to your hand. If you're the monarch, return that permanent card to the battlefield instead.",
    script: s([
      etb(becomeMonarch),
      upkeep(ifMonarch({ op: 'move', what: { target: 0 }, to: 'battlefield' }, { op: 'move', what: { target: 0 }, to: 'hand' }), {
        targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'], maxManaValue: 3 } }],
      }),
    ]),
  },

  'Court of Embereth': {
    oracleText:
      "When this enchantment enters, you become the monarch.\nAt the beginning of your upkeep, create a 3/1 red Knight creature token. Then if you're the monarch, this enchantment deals X damage to each opponent, where X is the number of creatures you control.",
    script: s([etb(becomeMonarch), upkeep({ op: 'sequence', effects: [make(KNIGHT), ifMonarch({ op: 'dealDamage', amount: { count: creatureYouControl }, to: 'opponents' })] })]),
  },

  'Court of Grace': {
    oracleText:
      "When this enchantment enters, you become the monarch.\nAt the beginning of your upkeep, create a 1/1 white Spirit creature token with flying. If you're the monarch, create a 4/4 white Angel creature token with flying instead.",
    script: s([etb(becomeMonarch), upkeep(ifMonarch(make(ANGEL), make(SPIRIT)))]),
  },

  'Court of Ire': {
    oracleText:
      "When this enchantment enters, you become the monarch.\nAt the beginning of your upkeep, this enchantment deals 2 damage to any target. If you're the monarch, it deals 7 damage instead.",
    script: s([etb(becomeMonarch), upkeep(ifMonarch({ op: 'dealDamage', amount: 7, to: { target: 0 } }, { op: 'dealDamage', amount: 2, to: { target: 0 } }), { targets: [{ kind: 'any' }] })]),
  },

  'Fealty to the Realm': {
    oracleText:
      'Enchant creature\nWhen this Aura enters, you become the monarch.\nThe monarch controls enchanted creature.\nEnchanted creature attacks each combat if able and can\'t attack you.',
    script: manual(['Encantar criatura. O monarca controla a criatura encantada, que ataca todo combate se puder e não pode atacar você.'], [{ label: 'virar monarca', steps: [{ do: 'monarch' }] }]),
  },

  'Flowering of the White Tree': {
    oracleText: 'Legendary creatures you control get +2/+1 and have ward {1}.\nNonlegendary creatures you control get +1/+1.',
    script: s(
      [
        { kind: 'static', applies: { ...creatureYouControl, supertypes: ['Legendary'] }, power: 2, toughness: 1 },
        { kind: 'static', applies: { ...creatureYouControl, notSupertypes: ['Legendary'] }, power: 1, toughness: 1 },
      ],
      { manualText: ['Suas criaturas lendárias têm guarda {1} (manual).'] },
    ),
  },

  'Oath of Eorl': {
    oracleText:
      '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — Create two 1/1 white Human Soldier creature tokens.\nII — Create two 2/2 red Human Knight creature tokens with trample and haste.\nIII — Put an indestructible counter on up to one target Human. You become the monarch.',
    script: s([etb(make(HUMAN_SOLDIER, 2))], {
      manualText: ['Saga: um marcador de saber ao entrar e depois de cada compra; sacrifique depois do III (manual, use os atalhos).'],
      assists: [
        { label: 'II — 2 Cavaleiros', steps: [{ do: 'counters', counter: 'lore', delta: 1 }, { do: 'createToken', token: HUMAN_KNIGHT, count: 2 }] },
        { label: 'III — monarca', steps: [{ do: 'counters', counter: 'lore', delta: 1 }, { do: 'monarch' }] },
      ],
    }),
    note: 'chapter I happens as it enters; II and III are buttons',
  },

  'Shared Animosity': {
    oracleText: 'Whenever a creature you control attacks, it gets +1/+0 until end of turn for each other attacking creature that shares a creature type with it.',
    script: s([], { manualText: ['Criatura sua atacando: +1/+0 até o fim do turno por outra criatura atacante que compartilhe um tipo com ela (manual).'] }),
  },

  // --- Instants and sorceries ---------------------------------------------

  'Arcane Denial': {
    oracleText: 'Counter target spell. Its controller may draw up to two cards at the beginning of the next turn\'s upkeep.\nYou draw a card at the beginning of the next turn\'s upkeep.',
    script: s([spell({ op: 'counterSpell', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { zone: 'stack', excludeSelf: true } }] })], {
      manualText: ['Na manutenção do próximo turno: o controlador da mágica anulada pode comprar até dois cards, e você compra um (manual).'],
    }),
  },

  'Boros Charm': {
    oracleText: 'Choose one —\n• Boros Charm deals 4 damage to target player or planeswalker.\n• Permanents you control gain indestructible until end of turn.\n• Target creature gains double strike until end of turn.',
    script: s([
      modal(1, 1, [
        mode('4 de dano a um jogador ou planeswalker', { op: 'dealDamage', amount: 4, to: { target: 0 } }, [{ kind: 'playerOrPlaneswalker' }]),
        mode('seus permanentes ganham indestrutível', { op: 'pump', what: { each: { controller: 'you' } }, power: 0, toughness: 0, keywords: ['indestructible'] }),
        mode('uma criatura ganha golpe duplo', { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['double strike'] }, [{ kind: 'object', selector: creature }]),
      ]),
    ]),
  },

  Counterspell: {
    oracleText: 'Counter target spell.',
    script: s([spell({ op: 'counterSpell', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { zone: 'stack', excludeSelf: true } }] })]),
  },

  "Dovin's Veto": {
    oracleText: "This spell can't be countered.\nCounter target noncreature spell.",
    script: s([spell({ op: 'counterSpell', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { zone: 'stack', excludeSelf: true, notTypes: ['Creature'] } }] })], {
      manualText: ['Esta mágica não pode ser anulada (manual).'],
    }),
  },

  'Flawless Maneuver': {
    oracleText: 'If you control a commander, you may cast this spell without paying its mana cost.\nCreatures you control gain indestructible until end of turn.',
    script: s([spell({ op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['indestructible'] })], {
      manualText: ['Controlando um comandante, pode ser conjurada sem pagar o custo de mana (manual).'],
    }),
  },

  'Generous Gift': {
    oracleText: 'Destroy target permanent. Its controller creates a 3/3 green Elephant creature token.',
    script: s([
      spell(
        { op: 'sequence', effects: [{ op: 'destroy', what: { target: 0 } }, { op: 'createToken', player: { controllerOf: 0 }, token: ELEPHANT, count: 1 }] },
        { targets: [{ kind: 'object', selector: {} }] },
      ),
    ]),
    note: 'an indestructible permanent survives and its controller still gets the Elephant',
  },

  "Teferi's Protection": {
    oracleText:
      'Until your next turn, your life total can\'t change and you gain protection from everything. All permanents you control phase out. (While they\'re phased out, they\'re treated as though they don\'t exist. They phase in before you untap during your untap step.)\nExile Teferi\'s Protection.',
    script: manual(['Até o seu próximo turno: sua vida não muda, você tem proteção contra tudo e todos os seus permanentes entram em fase. Exile esta carta.']),
  },

  'Unbreakable Formation': {
    oracleText:
      'Creatures you control gain indestructible until end of turn.\nAddendum — If you cast this spell during your main phase, put a +1/+1 counter on each of those creatures and they gain vigilance until end of turn.',
    note: 'the addendum reads the phase at resolution',
    script: s([
      spell({
        op: 'sequence',
        effects: [
          { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['indestructible'] },
          {
            op: 'conditional',
            if: { kind: 'yourMainPhase' },
            then: {
              op: 'sequence',
              effects: [
                { op: 'addCounters', what: { each: creatureYouControl }, counter: '+1/+1', count: 1 },
                { op: 'pump', what: { each: creatureYouControl }, power: 0, toughness: 0, keywords: ['vigilance'] },
              ],
            },
          },
        ],
      }),
    ]),
  },

  'Call for Aid': {
    oracleText:
      "Gain control of all creatures target opponent controls until end of turn. Untap those creatures. They gain haste until end of turn. You can't attack that player this turn. You can't sacrifice those creatures this turn.",
    script: manual(['Ganhe o controle das criaturas de um oponente alvo até o fim do turno, desvire-as e dê ímpeto. Você não pode atacar esse jogador nem sacrificar essas criaturas neste turno.']),
  },

  'Forth Eorlingas!': {
    oracleText:
      'Create X 2/2 red Human Knight creature tokens with trample and haste.\nWhenever one or more creatures you control deal combat damage to one or more players this turn, you become the monarch.',
    script: s([spell(make(HUMAN_KNIGHT, 'x'))], {
      manualText: ['Neste turno, quando suas criaturas causarem dano de combate a jogadores, você vira o monarca (manual).'],
      assists: [{ label: 'virar monarca', steps: [{ do: 'monarch' }] }],
    }),
  },

  'Increasing Devotion': {
    oracleText:
      'Create five 1/1 white Human creature tokens. If this spell was cast from a graveyard, create ten of those tokens instead.\nFlashback {7}{W}{W} (You may cast this card from your graveyard for its flashback cost. Then exile it.)',
    script: s([spell({ op: 'conditional', if: { kind: 'enteredFrom', what: 'self', zone: 'graveyard' }, then: make(HUMAN, 10), else: make(HUMAN, 5) })], {
      manualText: ['Recapitular {7}{W}{W}: conjure do cemitério e depois exile (manual).'],
    }),
  },

  'Supreme Verdict': {
    oracleText: "This spell can't be countered.\nDestroy all creatures.",
    script: s([spell({ op: 'destroy', what: { each: creature } })], { manualText: ['Esta mágica não pode ser anulada (manual).'] }),
  },

  'Taunt from the Rampart': {
    oracleText: "Goad all creatures your opponents control. Until your next turn, those creatures can't block. (Until your next turn, those creatures attack each combat if able and attack a player other than you if able.)",
    script: manual(['Provoque todas as criaturas dos oponentes; até o seu próximo turno elas não bloqueiam e atacam outro jogador se puderem.']),
  },
};
