/**
 * Grist, Voracious Larva — the friend's graveyard deck (F6). Every non-land
 * card is either scripted faithfully, scripted in part with `manualText`
 * saying what stays with the table, or `manualOnly` with shortcuts. A `note`
 * says where a script bends the card.
 */
import type { Effect } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import {
  BLOOD_TOKEN,
  INSECT_BG,
  INSECT_G,
  TREASURE_TOKEN,
  creatureCardsInYourGraveyard,
  draw,
  drain,
  equip,
  etb,
  make,
  manual,
  mill,
  s,
  spell,
  targetCreatureCardInYourGraveyard,
  token,
} from './shared';

const insectBGFlying = token('Insect', ['B', 'G'], [1, 1], ['Insect'], ['flying']);
const permanentTypes = ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'] as const;

export const GRIST_SCRIPTS: Record<string, ScriptEntry> = {
  'Grist, Voracious Larva': {
    oracleText:
      "Deathtouch\nWhenever Grist or another creature you control enters, if it entered from your graveyard or you cast it from your graveyard, you may pay {G}. If you do, exile Grist, then return it to the battlefield transformed under its owner's control.",
    note: '"you cast it from your graveyard" and "entered from your graveyard" are the same fact to the engine: enteredFrom is the zone it was cast from',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'entersBattlefield', which: { types: ['Creature'], controller: 'you' } },
        condition: { kind: 'enteredFrom', what: 'subject', zone: 'graveyard' },
        effect: {
          op: 'optional',
          prompt: 'Pagar {G} para transformar Grist?',
          cost: '{G}',
          then: {
            op: 'sequence',
            effects: [
              { op: 'move', what: 'self', to: 'exile' },
              { op: 'move', what: 'chosen', to: 'battlefield', transformed: true },
            ],
          },
        },
      },
    ]),
    back: {
      oracleText:
        "+1: Create a 1/1 black and green Insect creature token, then mill two cards. Put a deathtouch counter on the token if a black card was milled this way.\n−2: Destroy target artifact or enchantment.\n−6: For each creature card in your graveyard, create a token that's a copy of it, except it's a 1/1 black and green Insect.",
      script: s(
        [
          {
            kind: 'activated',
            cost: { loyalty: 1 },
            effect: {
              op: 'sequence',
              effects: [
                mill(2),
                {
                  op: 'conditional',
                  if: { kind: 'chosenIs', selector: { colors: ['B'] } },
                  then: { op: 'sequence', effects: [make(INSECT_BG), { op: 'addCounters', what: 'chosen', counter: 'deathtouch', count: 1 }] },
                  else: make(INSECT_BG),
                },
              ],
            },
          },
          {
            kind: 'activated',
            cost: { loyalty: -2 },
            targets: [{ kind: 'object', selector: { types: ['Artifact', 'Enchantment'] } }],
            effect: { op: 'destroy', what: { target: 0 } },
          },
          {
            kind: 'activated',
            cost: { loyalty: -6 },
            effect: {
              op: 'copyToken',
              what: { inZone: 'graveyard', of: 'controller', filter: { types: ['Creature'] } },
              overrides: { power: 1, toughness: 1, colors: ['B', 'G'], types: ['Creature'], subtypes: ['Insect'] },
            },
          },
        ],
        { loyalty: 3 },
      ),
    },
  },

  'Cauldron of Essence': {
    oracleText:
      'Whenever a creature you control dies, each opponent loses 1 life and you gain 1 life.\n{1}{B}{G}, {T}, Sacrifice a creature: Return target creature card from your graveyard to the battlefield. Activate only as a sorcery.',
    script: s([
      { kind: 'triggered', trigger: { on: 'dies', which: { types: ['Creature'], controller: 'you' } }, effect: drain(1) },
      {
        kind: 'activated',
        cost: { mana: '{1}{B}{G}', tap: true, sacrifice: { what: { types: ['Creature'] }, count: 1 } },
        timing: 'sorcery',
        targets: [targetCreatureCardInYourGraveyard()],
        effect: { op: 'move', what: { target: 0 }, to: 'battlefield' },
      },
    ]),
  },

  'Conduit of Worlds': {
    oracleText:
      "You may play lands from your graveyard.\n{T}: Choose target nonland permanent card in your graveyard. If you haven't cast a spell this turn, you may cast that card. If you do, you can't cast additional spells this turn. Activate only as a sorcery.",
    script: manual(['Jogar terrenos e conjurar um permanente do cemitério, com a restrição de mágicas por turno.']),
  },

  'Hedge Shredder': {
    oracleText:
      'Whenever this Vehicle attacks, you may mill two cards.\nWhenever one or more land cards are put into your graveyard from your library, put them onto the battlefield tapped.\nCrew 1 (Tap any number of creatures you control with total power 1 or more: This Vehicle becomes an artifact creature until end of turn.)',
    script: manual(['Tripular 1, moer 2 ao atacar e terrenos moídos entram virados.'], [{ label: 'moer 2', steps: [{ do: 'mill', count: 2 }] }]),
  },

  Skullclamp: {
    oracleText: 'Equipped creature gets +1/-1.\nWhenever equipped creature dies, draw two cards.\nEquip {1}',
    script: s([
      { kind: 'static', applies: { hostOfSelf: true }, power: 1, toughness: -1 },
      { kind: 'triggered', trigger: { on: 'dies', which: { hostOfSelf: true } }, effect: draw(2) },
      equip('{1}'),
    ]),
  },

  'Aatchik, Emerald Radian': {
    oracleText:
      'When Aatchik enters, create a 1/1 green Insect creature token for each artifact and/or creature card in your graveyard.\nWhenever another Insect you control dies, put a +1/+1 counter on Aatchik. Each opponent loses 1 life.',
    script: s([
      etb(make(INSECT_G, { count: { zone: 'graveyard', controller: 'you', types: ['Artifact', 'Creature'] } })),
      {
        kind: 'triggered',
        trigger: { on: 'dies', which: { subtypes: ['Insect'], controller: 'you', excludeSelf: true } },
        effect: {
          op: 'sequence',
          effects: [
            { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 },
            { op: 'loseLife', player: 'opponents', amount: 1 },
          ],
        },
      },
    ]),
  },

  'Aftermath Analyst': {
    oracleText:
      'When this creature enters, mill three cards. (Put the top three cards of your library into your graveyard.)\n{3}{G}, Sacrifice this creature: Return all land cards from your graveyard to the battlefield tapped.',
    script: s([
      etb(mill(3)),
      {
        kind: 'activated',
        cost: { mana: '{3}{G}', sacrificeSelf: true },
        effect: { op: 'move', what: { inZone: 'graveyard', of: 'controller', filter: { types: ['Land'] } }, to: 'battlefield', tapped: true },
      },
    ]),
  },

  "Amzu, Swarm's Hunger": {
    oracleText:
      'Flying, menace\nOther Insects you control have menace.\nWhenever one or more cards leave your graveyard, you may create a 1/1 black and green Insect creature token, then put a number of +1/+1 counters on it equal to the greatest mana value among those cards. Do this only once each turn.',
    note: 'once each turn it reads the mana value of the first card that left, not the greatest among a batch',
    script: s([
      { kind: 'static', applies: { subtypes: ['Insect'], controller: 'you', excludeSelf: true }, keywords: ['menace'] },
      {
        kind: 'triggered',
        trigger: { on: 'leavesGraveyard', which: { controller: 'you' } },
        oncePerTurn: true,
        effect: {
          op: 'sequence',
          effects: [
            make(INSECT_BG),
            { op: 'addCounters', what: 'chosen', counter: '+1/+1', count: { manaValueOf: 'subject' } },
          ],
        },
      },
    ]),
  },

  Bloodghast: {
    oracleText:
      "This creature can't block.\nThis creature has haste as long as an opponent has 10 or less life.\nLandfall — Whenever a land you control enters, you may return this card from your graveyard to the battlefield.",
    script: s([
      { kind: 'static', applies: { isSelf: true }, flags: ['cantBlock'] },
      { kind: 'static', applies: { isSelf: true }, keywords: ['haste'], condition: { kind: 'opponentLifeAtMost', life: 10 } },
      {
        kind: 'triggered',
        zone: 'graveyard',
        trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } },
        effect: { op: 'optional', prompt: 'Voltar Bloodghast do cemitério?', then: { op: 'move', what: 'self', to: 'battlefield' } },
      },
    ]),
  },

  Cankerbloom: {
    oracleText:
      '{1}, Sacrifice this creature: Choose one —\n• Destroy target artifact.\n• Destroy target enchantment.\n• Proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)',
    note: 'each mode is its own ability; proliferate stays manual',
    script: s(
      [
        {
          kind: 'activated',
          cost: { mana: '{1}', sacrificeSelf: true },
          targets: [{ kind: 'object', selector: { types: ['Artifact'] } }],
          effect: { op: 'destroy', what: { target: 0 } },
        },
        {
          kind: 'activated',
          cost: { mana: '{1}', sacrificeSelf: true },
          targets: [{ kind: 'object', selector: { types: ['Enchantment'] } }],
          effect: { op: 'destroy', what: { target: 0 } },
        },
      ],
      { manualText: ['Modo proliferar: sacrifique pelo menu e adicione os marcadores à mão.'] },
    ),
  },

  'Colossal Grave-Reaver': {
    oracleText:
      'Flying\nWhenever this creature enters or attacks, mill three cards.\nWhenever one or more creature cards are put into your graveyard from your library, put one of them onto the battlefield.',
    script: s(
      [etb(mill(3)), { kind: 'triggered', trigger: { on: 'attacks', which: 'self' }, effect: mill(3) }],
      { manualText: ['Quando criaturas forem moídas: coloque uma delas no campo (manual).'] },
    ),
  },

  'Eternal Witness': {
    oracleText: 'When this creature enters, you may return target card from your graveyard to your hand.',
    script: s([etb({ op: 'move', what: { target: 0 }, to: 'hand' }, { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you' } }] })]),
  },

  'Fiend Artisan': {
    oracleText:
      'This creature gets +1/+1 for each creature card in your graveyard.\n{X}{B/G}, {T}, Sacrifice another creature: Search your library for a creature card with mana value X or less, put it onto the battlefield, then shuffle. Activate only as a sorcery.',
    script: s([{ kind: 'static', applies: { isSelf: true }, plus: creatureCardsInYourGraveyard }], {
      manualText: ['{X}{B/G}, {T}, sacrificar outra criatura: buscar criatura de valor X ou menos para o campo (manual).'],
    }),
  },

  'Golgari Grave-Troll': {
    oracleText:
      'This creature enters with a +1/+1 counter on it for each creature card in your graveyard.\n{1}, Remove a +1/+1 counter from this creature: Regenerate this creature.\nDredge 6 (If you would draw a card, you may mill six cards instead. If you do, return this card from your graveyard to your hand.)',
    script: s([{ kind: 'entersWithCounters', counter: '+1/+1', count: creatureCardsInYourGraveyard }], {
      manualText: ['Regenerar removendo marcador e Dragar 6 (manual).'],
    }),
  },

  'Grave Researcher': {
    oracleText:
      'At the beginning of your upkeep, surveil 1. Then if there are three or more creature cards in your graveyard, this creature becomes prepared. (While it\'s prepared, you may cast a copy of its spell. Doing so unprepares it.)',
    script: s([{ kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: { op: 'surveil', count: 1 } }], {
      manualText: ['"Preparado" e conjurar a cópia de Reanimate (manual).'],
    }),
  },

  'Gray Merchant of Asphodel': {
    oracleText:
      'When this creature enters, each opponent loses X life, where X is your devotion to black. You gain life equal to the life lost this way. (Each {B} in the mana costs of permanents you control counts toward your devotion to black.)',
    script: s([
      etb({
        op: 'sequence',
        effects: [
          { op: 'loseLife', player: 'opponents', amount: { devotion: ['B'] } },
          { op: 'gainLife', player: 'controller', amount: { product: [{ devotion: ['B'] }, 'opponents'] } },
        ],
      }),
    ]),
  },

  'Haywire Mite': {
    oracleText: 'When this creature dies, you gain 2 life.\n{G}, Sacrifice this creature: Exile target noncreature artifact or noncreature enchantment.',
    script: s([
      { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, effect: { op: 'gainLife', player: 'controller', amount: 2 } },
      {
        kind: 'activated',
        cost: { mana: '{G}', sacrificeSelf: true },
        targets: [{ kind: 'object', selector: { types: ['Artifact', 'Enchantment'], notTypes: ['Creature'] } }],
        effect: { op: 'exile', what: { target: 0 } },
      },
    ]),
  },

  'Honest Rutstein': {
    oracleText: 'When Honest Rutstein enters, return target creature card from your graveyard to your hand.\nCreature spells you cast cost {1} less to cast.',
    script: s([etb({ op: 'move', what: { target: 0 }, to: 'hand' }, { targets: [targetCreatureCardInYourGraveyard()] })], {
      manualText: ['Mágicas de criatura custam {1} a menos — a engine não reduz custo.'],
    }),
  },

  'Hornet Queen': {
    oracleText: 'Flying, deathtouch\nWhen this creature enters, create four 1/1 green Insect creature tokens with flying and deathtouch.',
    script: s([etb(make(token('Insect', ['G'], [1, 1], ['Insect'], ['flying', 'deathtouch']), 4))]),
  },

  'Icetill Explorer': {
    oracleText:
      'You may play an additional land on each of your turns.\nYou may play lands from your graveyard.\nLandfall — Whenever a land you control enters, mill a card.',
    note: 'playing lands from your own graveyard is already open at this table (ADR-027)',
    script: s([
      { kind: 'extraLandDrop', count: 1 },
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } }, effect: mill(1) },
    ]),
  },

  'Izoni, Thousand-Eyed': {
    oracleText:
      'Undergrowth — When Izoni enters, create a 1/1 black and green Insect creature token for each creature card in your graveyard.\n{B}{G}, Sacrifice another creature: You gain 1 life and draw a card.',
    script: s([
      etb(make(INSECT_BG, creatureCardsInYourGraveyard)),
      {
        kind: 'activated',
        cost: { mana: '{B}{G}', sacrifice: { what: { types: ['Creature'], excludeSelf: true }, count: 1 } },
        effect: { op: 'sequence', effects: [{ op: 'gainLife', player: 'controller', amount: 1 }, draw(1)] },
      },
    ]),
  },

  'Massacre Wurm': {
    oracleText: 'When this creature enters, creatures your opponents control get -2/-2 until end of turn.\nWhenever a creature an opponent controls dies, that player loses 2 life.',
    script: s([
      etb({ op: 'pump', what: { each: { types: ['Creature'], controller: 'opponent' } }, power: -2, toughness: -2 }),
      { kind: 'triggered', trigger: { on: 'dies', which: { types: ['Creature'], controller: 'opponent' } }, effect: { op: 'loseLife', player: 'subjectPlayer', amount: 2 } },
    ]),
  },

  'Meren of Clan Nel Toth': {
    oracleText:
      "Whenever another creature you control dies, you get an experience counter.\nAt the beginning of your end step, choose target creature card in your graveyard. If that card's mana value is less than or equal to the number of experience counters you have, return it to the battlefield. Otherwise, put it into your hand.",
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'dies', which: { types: ['Creature'], controller: 'you', excludeSelf: true } },
        effect: { op: 'addPlayerCounters', player: 'controller', counter: 'experience', count: 1 },
      },
      {
        kind: 'triggered',
        trigger: { on: 'endStep', whose: 'you' },
        targets: [targetCreatureCardInYourGraveyard()],
        effect: {
          op: 'conditional',
          if: { kind: 'compare', left: { manaValueOf: { target: 0 } }, op: '<=', right: { playerCounter: 'experience' } },
          then: { op: 'move', what: { target: 0 }, to: 'battlefield' },
          else: { op: 'move', what: { target: 0 }, to: 'hand' },
        },
      },
    ]),
  },

  'Nyx Weaver': {
    oracleText:
      'Reach\nAt the beginning of your upkeep, mill two cards. (Put the top two cards of your library into your graveyard.)\n{1}{B}{G}, Exile this creature: Return target card from your graveyard to your hand.',
    script: s([
      { kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: mill(2) },
      {
        kind: 'activated',
        cost: { mana: '{1}{B}{G}', exileSelf: true },
        targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you' } }],
        effect: { op: 'move', what: { target: 0 }, to: 'hand' },
      },
    ]),
  },

  'Old Rutstein': {
    oracleText:
      'When Old Rutstein enters and at the beginning of your upkeep, mill a card. If a land card is milled this way, create a Treasure token. If a creature card is milled this way, create a 1/1 green Insect creature token. If a noncreature, nonland card is milled this way, create a Blood token.',
    note: 'one card is milled, so the three "if"s are exclusive — nested so a created token is never read as the milled card',
    script: (() => {
      const effect: Effect = {
        op: 'sequence',
        effects: [
          mill(1),
          {
            op: 'conditional',
            if: { kind: 'chosenIs', selector: { types: ['Land'] } },
            then: make(TREASURE_TOKEN),
            else: {
              op: 'conditional',
              if: { kind: 'chosenIs', selector: { types: ['Creature'] } },
              then: make(INSECT_G),
              else: { op: 'conditional', if: { kind: 'chosenIs', selector: {} }, then: make(BLOOD_TOKEN) },
            },
          },
        ],
      };
      return s([etb(effect), { kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect }]);
    })(),
  },

  'Old Stickfingers': {
    oracleText:
      "When you cast this spell, reveal cards from the top of your library until you reveal X creature cards. Put all creature cards revealed this way into your graveyard, then put the rest on the bottom of your library in a random order.\nOld Stickfingers's power and toughness are each equal to the number of creature cards in your graveyard.",
    script: s([{ kind: 'static', applies: { isSelf: true }, plus: creatureCardsInYourGraveyard }], {
      manualText: ['Ao conjurar: revelar até X criaturas, criaturas para o cemitério e o resto no fundo (manual).'],
    }),
  },

  'Reassembling Skeleton': {
    oracleText: '{1}{B}: Return this card from your graveyard to the battlefield tapped.',
    script: s([{ kind: 'activated', zone: 'graveyard', cost: { mana: '{1}{B}' }, effect: { op: 'move', what: 'self', to: 'battlefield', tapped: true } }]),
  },

  'Sakura-Tribe Elder': {
    oracleText: 'Sacrifice this creature: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.',
    script: s([
      {
        kind: 'activated',
        cost: { sacrificeSelf: true },
        effect: { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true },
      },
    ]),
  },

  'Scute Swarm': {
    oracleText:
      'Landfall — Whenever a land you control enters, create a 1/1 green Insect creature token. If you control six or more lands, create a token that\'s a copy of this creature instead.',
    // The copy half doubles the swarm on every land drop: mandatory, so a few
    // turns put hundreds of triggers on the stack and hundreds of cards on the
    // table. The Insect half is automated; the copy is a button the owner
    // presses once per swarm, the way the table would handle it by hand.
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'entersBattlefield', which: { types: ['Land'], controller: 'you' } },
          effect: {
            op: 'conditional',
            if: { kind: 'compare', left: { count: { types: ['Land'], controller: 'you' } }, op: '<', right: 6 },
            then: make(INSECT_G),
          },
        },
      ],
      {
        manualText: ['Com seis ou mais terrenos, cada terreno que entra cria uma cópia desta criatura em vez do Inseto (manual).'],
        assists: [{ label: 'copiar o enxame', steps: [{ do: 'copySelf' }] }],
      },
    ),
  },

  'Sheoldred, Whispering One': {
    oracleText:
      "Swampwalk (This creature can't be blocked as long as defending player controls a Swamp.)\nAt the beginning of your upkeep, return target creature card from your graveyard to the battlefield.\nAt the beginning of each opponent's upkeep, that player sacrifices a creature of their choice.",
    script: s(
      [
        { kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, targets: [targetCreatureCardInYourGraveyard()], effect: { op: 'move', what: { target: 0 }, to: 'battlefield' } },
        {
          kind: 'triggered',
          trigger: { on: 'beginningOfUpkeep', whose: 'opponents' },
          effect: { op: 'sacrifice', player: 'subjectPlayer', what: { types: ['Creature'] }, count: 1 },
        },
      ],
      { manualText: ['Travessia de pântano: não pode ser bloqueada se o defensor controla um Pântano (manual).'] },
    ),
  },

  Six: {
    oracleText:
      'Reach\nWhenever Six attacks, mill three cards. You may put a land card from among them into your hand.\nDuring your turn, nonland permanent cards in your graveyard have retrace. (You may cast permanent cards from your graveyard by discarding a land card in addition to paying their other costs.)',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: 'self' },
          effect: {
            op: 'sequence',
            effects: [mill(3), { op: 'choose', from: 'chosen', filter: { types: ['Land'] }, min: 0, max: 1, to: 'hand', prompt: 'um terreno moído para a mão?' }],
          },
        },
      ],
      { manualText: ['Retrace no seu turno: conjure do cemitério descartando um terreno (manual).'] },
    ),
  },

  'Skull Prophet': {
    oracleText: '{T}: Add {B} or {G}.\n{T}: Mill two cards. (Put the top two cards of your library into your graveyard.)',
    script: s([
      { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B', 'G'] }] },
      { kind: 'activated', cost: { tap: true }, effect: mill(2) },
    ]),
  },

  "Stitcher's Supplier": {
    oracleText: 'When this creature enters or dies, mill three cards. (Put the top three cards of your library into your graveyard.)',
    script: s([etb(mill(3)), { kind: 'triggered', trigger: { on: 'dies', which: 'self' }, effect: mill(3) }]),
  },

  'Syr Konrad, the Grim': {
    oracleText:
      'Whenever another creature dies, or a creature card is put into a graveyard from anywhere other than the battlefield, or a creature card leaves your graveyard, Syr Konrad deals 1 damage to each opponent.\n{1}{B}: Each player mills a card. (They each put the top card of their library into their graveyard.)',
    script: s(
      [
        { kind: 'triggered', trigger: { on: 'dies', which: { types: ['Creature'], excludeSelf: true } }, effect: { op: 'dealDamage', amount: 1, to: 'opponents' } },
        { kind: 'triggered', trigger: { on: 'leavesGraveyard', which: { types: ['Creature'], controller: 'you' } }, effect: { op: 'dealDamage', amount: 1, to: 'opponents' } },
        { kind: 'activated', cost: { mana: '{1}{B}' }, effect: { op: 'mill', player: 'each', count: 1 } },
      ],
      { manualText: ['Criatura indo para um cemitério de fora do campo (moída, descartada): 1 de dano a cada oponente (manual).'] },
    ),
  },

  'The Swarmweaver': {
    oracleText:
      'When The Swarmweaver enters, create two 1/1 black and green Insect creature tokens with flying.\nDelirium — As long as there are four or more card types among cards in your graveyard, Insects and Spiders you control get +1/+1 and have deathtouch.',
    script: s([
      etb(make(insectBGFlying, 2)),
      {
        kind: 'static',
        applies: { subtypes: ['Insect', 'Spider'], controller: 'you' },
        power: 1,
        toughness: 1,
        keywords: ['deathtouch'],
        condition: { kind: 'compare', left: 'cardTypesInGraveyard', op: '>=', right: 4 },
      },
    ]),
  },

  'Wight of the Reliquary': {
    oracleText:
      'Vigilance\nThis creature gets +1/+1 for each creature card in your graveyard.\n{T}, Sacrifice another creature: Search your library for a land card, put it onto the battlefield tapped, then shuffle.',
    script: s([
      { kind: 'static', applies: { isSelf: true }, plus: creatureCardsInYourGraveyard },
      {
        kind: 'activated',
        cost: { tap: true, sacrifice: { what: { types: ['Creature'], excludeSelf: true }, count: 1 } },
        effect: { op: 'searchLibrary', filter: { types: ['Land'] }, count: 1, to: 'battlefield', tapped: true },
      },
    ]),
  },

  'Zask, Skittering Swarmlord': {
    oracleText:
      'You may play lands and cast Insect spells from your graveyard.\nWhenever another Insect you control dies, put it on the bottom of its owner\'s library, then mill two cards. (Put the top two cards of your library into your graveyard.)\n{1}{B/G}: Target Insect gets +1/+0 and gains deathtouch until end of turn. ({B/G} can be paid with either {B} or {G}.)',
    note: 'playing from your own graveyard is already open at this table (ADR-027)',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'dies', which: { subtypes: ['Insect'], controller: 'you', excludeSelf: true } },
        effect: { op: 'sequence', effects: [{ op: 'move', what: 'subject', to: 'library', position: 'bottom' }, mill(2)] },
      },
      {
        kind: 'activated',
        cost: { mana: '{1}{B/G}' },
        targets: [{ kind: 'object', selector: { subtypes: ['Insect'] } }],
        effect: { op: 'pump', what: { target: 0 }, power: 1, toughness: 0, keywords: ['deathtouch'] },
      },
    ]),
  },

  'Animate Dead': {
    oracleText:
      'Enchant creature card in a graveyard\nWhen this Aura enters, if it\'s on the battlefield, it loses "enchant creature card in a graveyard" and gains "enchant creature put onto the battlefield with this Aura." Return enchanted creature card to the battlefield under your control and attach this Aura to it. When this Aura leaves the battlefield, that creature\'s controller sacrifices it.\nEnchanted creature gets -1/-0.',
    script: manual(['Devolva a criatura do cemitério ao campo, anexe a Aura e dê −1/−0; se a Aura sair, sacrifique a criatura.']),
  },

  'Chthonian Nightmare': {
    oracleText:
      'When this enchantment enters, you get {E}{E}{E} (three energy counters).\nPay X {E}, Sacrifice a creature, Return this enchantment to its owner\'s hand: Return target creature card with mana value X from your graveyard to the battlefield. Activate only as a sorcery.',
    script: s([etb({ op: 'addPlayerCounters', player: 'controller', counter: 'energy', count: 3 })], {
      manualText: ['Pagar X energia, sacrificar uma criatura e voltar o encantamento à mão: criatura de valor X do cemitério ao campo (manual).'],
    }),
  },

  'Crawling Infestation': {
    oracleText:
      'At the beginning of your upkeep, you may mill two cards. (You may put the top two cards of your library into your graveyard.)\nWhenever one or more creature cards are put into your graveyard from anywhere during your turn, create a 1/1 green Insect creature token. This ability triggers only once each turn.',
    script: s(
      [{ kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: { op: 'optional', prompt: 'Moer 2?', then: mill(2) } }],
      { manualText: ['Criaturas indo para o seu cemitério no seu turno: um Inseto 1/1, uma vez por turno (manual).'], assists: [{ label: 'Inseto 1/1', steps: [{ do: 'createToken', token: INSECT_G }] }] },
    ),
  },

  'Crawling Sensation': {
    oracleText:
      'At the beginning of your upkeep, you may mill two cards. (You may put the top two cards of your library into your graveyard.)\nWhenever one or more land cards are put into your graveyard from anywhere for the first time each turn, create a 1/1 green Insect creature token.',
    script: s(
      [{ kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' }, effect: { op: 'optional', prompt: 'Moer 2?', then: mill(2) } }],
      { manualText: ['Terrenos indo para o seu cemitério pela primeira vez no turno: um Inseto 1/1 (manual).'], assists: [{ label: 'Inseto 1/1', steps: [{ do: 'createToken', token: INSECT_G }] }] },
    ),
  },

  'Insidious Roots': {
    oracleText:
      'Creature tokens you control have "{T}: Add one mana of any color."\nWhenever one or more creature cards leave your graveyard, create a 0/1 green Plant creature token, then put a +1/+1 counter on each Plant you control.',
    script: manual(
      ['Fichas de criatura geram mana de qualquer cor (a engine não concede habilidade de mana): toque-as à mão não é possível.', 'Criaturas saindo do cemitério: Planta 0/1 e +1/+1 em cada Planta.'],
      [{ label: 'Planta 0/1', steps: [{ do: 'createToken', token: token('Plant', ['G'], [0, 1], ['Plant']) }] }],
    ),
  },

  'Ripples of Undeath': {
    oracleText:
      'At the beginning of your first main phase, mill three cards. Then you may pay {1} and 3 life. If you do, put a card from among those cards into your hand.',
    script: manual(['Na primeira fase principal: moer 3; pague {1} e 3 de vida para pôr uma delas na mão.'], [
      { label: 'moer 3', steps: [{ do: 'mill', count: 3 }] },
    ]),
  },

  "Assassin's Trophy": {
    oracleText: 'Destroy target permanent an opponent controls. Its controller may search their library for a basic land card, put it onto the battlefield, then shuffle.',
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { controller: 'opponent' } }] })], {
      manualText: ['O controlador pode buscar um terreno básico para o campo (ele mesmo, pelo atalho "buscar").'],
    }),
  },

  'Beast Within': {
    oracleText: 'Destroy target permanent. Its controller creates a 3/3 green Beast creature token.',
    note: 'the Beast is created just before the destruction instead of just after, so its controller can still be read',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'createToken', player: { controllerOf: 0 }, count: 1, token: token('Beast', ['G'], [3, 3], ['Beast']) },
            { op: 'destroy', what: { target: 0 } },
          ],
        },
        { targets: [{ kind: 'object', selector: {} }] },
      ),
    ]),
  },

  'Deadly Dispute': {
    oracleText:
      'As an additional cost to cast this spell, sacrifice an artifact or creature.\nDraw two cards and create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")',
    script: s([spell({ op: 'sequence', effects: [draw(2), make(TREASURE_TOKEN)] }, { cost: { sacrifice: { what: { types: ['Artifact', 'Creature'] }, count: 1 } } })]),
  },

  Entomb: {
    oracleText: 'Search your library for a card, put that card into your graveyard, then shuffle.',
    script: s([spell({ op: 'searchLibrary', filter: {}, count: 1, to: 'graveyard' })]),
  },

  'Fell the Profane': {
    oracleText: 'Destroy target creature or planeswalker.',
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Creature', 'Planeswalker'] } }] })]),
    back: {
      oracleText: "As this land enters, you may pay 3 life. If you don't, it enters tapped.\n{T}: Add {B}.",
      script: s([
        { kind: 'entersTapped', orPayLife: 3 },
        { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['B'] }] },
      ]),
    },
  },

  'Grisly Salvage': {
    oracleText: 'Reveal the top five cards of your library. You may put a creature or land card from among them into your hand. Put the rest into your graveyard.',
    script: manual(['Revele 5: uma criatura ou terreno para a mão, o resto no cemitério (use "olhar 5").'], [{ label: 'olhar 5', steps: [{ do: 'lookTop', count: 5 }] }]),
  },

  Putrefy: {
    oracleText: "Destroy target artifact or creature. It can't be regenerated.",
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Artifact', 'Creature'] } }] })]),
  },

  'Village Rites': {
    oracleText: 'As an additional cost to cast this spell, sacrifice a creature.\nDraw two cards.',
    script: s([spell(draw(2), { cost: { sacrifice: { what: { types: ['Creature'] }, count: 1 } } })]),
  },

  'Grist, the Hunger Tide': {
    oracleText:
      "As long as Grist isn't on the battlefield, it's a 1/1 Insect creature in addition to its other types.\n+1: Create a 1/1 black and green Insect creature token, then mill a card. If an Insect card was milled this way, put a loyalty counter on Grist and repeat this process.\n−2: You may sacrifice a creature. When you do, destroy target creature or planeswalker.\n−5: Each opponent loses life equal to the number of creature cards in your graveyard.",
    note: 'the −2 target is chosen on activation rather than after the sacrifice',
    script: s(
      [
        { kind: 'whileOffBattlefield', types: ['Creature'], subtypes: ['Insect'], power: 1, toughness: 1 },
        {
          kind: 'activated',
          cost: { loyalty: 1 },
          effect: {
            op: 'sequence',
            effects: [
              make(INSECT_BG),
              mill(1),
              { op: 'conditional', if: { kind: 'chosenIs', selector: { subtypes: ['Insect'] } }, then: { op: 'addCounters', what: 'self', counter: 'loyalty', count: 1 } },
            ],
          },
        },
        {
          kind: 'activated',
          cost: { loyalty: -2 },
          targets: [{ kind: 'object', selector: { types: ['Creature', 'Planeswalker'] } }],
          effect: {
            op: 'optional',
            prompt: 'Sacrificar uma criatura para destruir o alvo?',
            requires: { kind: 'compare', left: { count: { types: ['Creature'], controller: 'you' } }, op: '>=', right: 1 },
            then: {
              op: 'sequence',
              effects: [
                { op: 'sacrifice', player: 'controller', what: { types: ['Creature'] }, count: 1 },
                { op: 'conditional', if: { kind: 'compare', left: 'chosenCount', op: '>=', right: 1 }, then: { op: 'destroy', what: { target: 0 } } },
              ],
            },
          },
        },
        { kind: 'activated', cost: { loyalty: -5 }, effect: { op: 'loseLife', player: 'opponents', amount: creatureCardsInYourGraveyard } },
      ],
      { loyalty: 3, manualText: ['+1: se moer um Inseto, repita o processo (a primeira vez é automática).'] },
    ),
  },

  'Buried Alive': {
    oracleText: 'Search your library for up to three creature cards, put them into your graveyard, then shuffle.',
    script: s([spell({ op: 'searchLibrary', filter: { types: ['Creature'] }, count: 3, to: 'graveyard' })]),
  },

  'Dread Return': {
    oracleText:
      'Return target creature card from your graveyard to the battlefield.\nFlashback—Sacrifice three creatures. (You may cast this card from your graveyard for its flashback cost. Then exile it.)',
    script: s([spell({ op: 'move', what: { target: 0 }, to: 'battlefield' }, { targets: [targetCreatureCardInYourGraveyard()] })], {
      manualText: ['Flashback sacrificando três criaturas (manual).'],
    }),
  },

  'Flare of Cultivation': {
    oracleText:
      "You may sacrifice a nontoken green creature rather than pay this spell's mana cost.\nSearch your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.",
    script: s(
      [
        spell({
          op: 'sequence',
          effects: [
            { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true },
            { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'hand' },
          ],
        }),
      ],
      { manualText: ['Custo alternativo: sacrificar uma criatura verde que não é ficha (a engine só aceita o custo de mana).'] },
    ),
  },

  Life: {
    oracleText: "All lands you control become 1/1 creatures until end of turn. They're still lands.",
    script: manual(['Life: terrenos viram 1/1 até o fim do turno. Death: criatura do cemitério ao campo, perca vida igual ao valor de mana.']),
  },

  'Life from the Loam': {
    oracleText:
      'Return up to three target land cards from your graveyard to your hand.\nDredge 3 (If you would draw a card, you may mill three cards instead. If you do, return this card from your graveyard to your hand.)',
    note: 'the lands are chosen on resolution instead of targeted',
    script: s([spell({ op: 'choose', from: { inZone: 'graveyard', of: 'controller', filter: { types: ['Land'] } }, min: 0, max: 3, to: 'hand', prompt: 'até três terrenos para a mão' })], {
      manualText: ['Dragar 3 (manual).'],
    }),
  },

  'Living Death': {
    oracleText:
      'Each player exiles all creature cards from their graveyard, then sacrifices all creatures they control, then puts all cards they exiled this way onto the battlefield.',
    script: manual(['Cada jogador exila as criaturas do cemitério, sacrifica as do campo e devolve as exiladas ao campo.']),
  },

  Reanimate: {
    oracleText: "Put target creature card from a graveyard onto the battlefield under your control. You lose life equal to that card's mana value.",
    note: 'the life is lost just before the creature arrives, reading its mana value while it is still in the graveyard',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'loseLife', player: 'controller', amount: { manaValueOf: { target: 0 } } },
            { op: 'move', what: { target: 0 }, to: 'battlefield' },
          ],
        },
        { targets: [{ kind: 'object', selector: { zone: 'graveyard', types: ['Creature'] } }] },
      ),
    ]),
  },

  'Rise of the Witch-king': {
    oracleText:
      'Each player sacrifices a creature of their choice. If you sacrificed a creature this way, you may return another permanent card from your graveyard to the battlefield.',
    script: manual(['Cada jogador sacrifica uma criatura; se você sacrificou, pode voltar outro permanente do seu cemitério ao campo.']),
  },

  'Squirming Emergence': {
    oracleText:
      'Fathomless descent — Return to the battlefield target nonland permanent card in your graveyard with mana value less than or equal to the number of permanent cards in your graveyard.',
    note: 'any nonland permanent card can be targeted; the mana value is checked on resolution',
    script: s([
      spell(
        {
          op: 'conditional',
          if: { kind: 'compare', left: { manaValueOf: { target: 0 } }, op: '<=', right: { count: { zone: 'graveyard', controller: 'you', types: [...permanentTypes] } } },
          then: { op: 'move', what: { target: 0 }, to: 'battlefield' },
        },
        { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Artifact', 'Creature', 'Enchantment', 'Planeswalker', 'Battle'] } }] },
      ),
    ]),
  },

  'Toxic Deluge': {
    oracleText: 'As an additional cost to cast this spell, pay X life.\nAll creatures get -X/-X until end of turn.',
    script: manual(['Pague X de vida: todas as criaturas recebem −X/−X até o fim do turno.']),
  },

  Unearth: {
    oracleText: 'Return target creature card with mana value 3 or less from your graveyard to the battlefield.\nCycling {2} ({2}, Discard this card: Draw a card.)',
    script: s([spell({ op: 'move', what: { target: 0 }, to: 'battlefield' }, { targets: [targetCreatureCardInYourGraveyard({ maxManaValue: 3 })] })], {
      manualText: ['Reciclar {2} (manual).'],
    }),
  },

  Victimize: {
    oracleText: 'Choose two target creature cards in your graveyard. Sacrifice a creature. If you do, return the chosen cards to the battlefield tapped.',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'sacrifice', player: 'controller', what: { types: ['Creature'] }, count: 1 },
            {
              op: 'conditional',
              if: { kind: 'compare', left: 'chosenCount', op: '>=', right: 1 },
              then: {
                op: 'sequence',
                effects: [
                  { op: 'move', what: { target: 0 }, to: 'battlefield', tapped: true },
                  { op: 'move', what: { target: 1 }, to: 'battlefield', tapped: true },
                ],
              },
            },
          ],
        },
        { targets: [targetCreatureCardInYourGraveyard(), targetCreatureCardInYourGraveyard()] },
      ),
    ]),
  },
};
