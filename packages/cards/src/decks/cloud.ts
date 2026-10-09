/**
 * Cloud, Ex-SOLDIER — the friend's Equipment deck (F6). Same rules as the
 * Grist file: faithful scripts, `manualText` for the part the table does, and
 * `manual` cards with shortcuts. Cost reductions (Cid, Danitha, Fighter Class,
 * Puresteel's metalcraft) stay with the table: the negative list has no cost
 * modifiers.
 */
import type { Effect, ObjectRef } from '@mtg-runner/engine';
import type { ScriptEntry } from '../scripts';
import { BASIC_LAND, TREASURE_TOKEN, draw, equip, equipped, etb, make, manual, modal, mode, s, spell, token, tutor } from './shared';

const REBEL = token('Rebel', ['R'], [2, 2], ['Rebel']);
const EQUIPMENT = { subtypes: ['Equipment'] };
const equipmentYouControl = { subtypes: ['Equipment'], controller: 'you' as const };
const creatureYouControl = { types: ['Creature' as const], controller: 'you' as const };

/** "you may attach that Equipment to target creature you control" */
const mayAttach = (what: ObjectRef, to: ObjectRef): Effect => ({
  op: 'optional',
  prompt: 'Anexar o equipamento?',
  then: { op: 'attach', what, to },
});

export const CLOUD_SCRIPTS: Record<string, ScriptEntry> = {
  'Cloud, Ex-SOLDIER': {
    oracleText:
      'Haste\nWhen Cloud enters, attach up to one target Equipment you control to it.\nWhenever Cloud attacks, draw a card for each equipped attacking creature you control. Then if Cloud has power 7 or greater, create two Treasure tokens.',
    note: '"up to one target" is a target plus a "you may" on resolution',
    script: s([
      etb(
        { op: 'optional', prompt: 'Anexar o equipamento ao Cloud?', then: { op: 'attach', what: { target: 0 }, to: 'self' } },
        { targets: [{ kind: 'object', selector: equipmentYouControl, prompt: 'anexar qual equipamento?' }] },
      ),
      {
        kind: 'triggered',
        trigger: { on: 'attacks', which: 'self' },
        effect: {
          op: 'sequence',
          effects: [
            draw({ count: { ...creatureYouControl, attacking: true, equipped: true } }),
            { op: 'conditional', if: { kind: 'compare', left: { powerOf: 'self' }, op: '>=', right: 7 }, then: make(TREASURE_TOKEN, 2) },
          ],
        },
      },
    ]),
  },

  // --- Equipment -----------------------------------------------------------

  'Behemoth Sledge': {
    oracleText: 'Equipped creature gets +2/+2 and has trample and lifelink.\nEquip {3}',
    script: s([equipped(2, 2, ['trample', 'lifelink']), equip('{3}')]),
  },

  'Blackblade Reforged': {
    oracleText: 'Equipped creature gets +1/+1 for each land you control.\nEquip legendary creature {3}\nEquip {7}',
    script: s([{ kind: 'static', applies: { hostOfSelf: true }, plus: { count: { types: ['Land'], controller: 'you' } } }, equip('{3}', { supertypes: ['Legendary'] }), equip('{7}')]),
  },

  'Buster Sword': {
    oracleText:
      'Equipped creature gets +3/+2.\nWhenever equipped creature deals combat damage to a player, draw a card, then you may cast a spell from your hand with mana value less than or equal to that damage without paying its mana cost.\nEquip {2}',
    script: s([equipped(3, 2), { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { hostOfSelf: true } }, effect: draw(1) }, equip('{2}')], {
      manualText: ['Depois de comprar: pode conjurar da mão, sem pagar, uma mágica de valor de mana até o dano causado (manual).'],
    }),
  },

  "Champion's Helm": {
    oracleText: "Equipped creature gets +2/+2.\nAs long as equipped creature is legendary, it has hexproof. (It can't be the target of spells or abilities your opponents control.)\nEquip {1}",
    script: s([equipped(2, 2), { kind: 'static', applies: { hostOfSelf: true, supertypes: ['Legendary'] }, keywords: ['hexproof'] }, equip('{1}')]),
  },

  'Colossus Hammer': {
    oracleText: 'Equipped creature gets +10/+10 and loses flying.\nEquip {8} ({8}: Attach to target creature you control. Equip only as a sorcery.)',
    script: s([equipped(10, 10), equip('{8}')], { manualText: ['A criatura equipada perde voar (manual).'] }),
  },

  'Conformer Shuriken': {
    oracleText:
      'Equipped creature has "Whenever this creature attacks, tap target creature defending player controls. If that creature has greater power than this creature, put a number of +1/+1 counters on this creature equal to the difference."\nEquip {2}',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: { hostOfSelf: true } },
          targets: [{ kind: 'object', selector: { types: ['Creature'], controller: 'opponent' }, prompt: 'virar qual criatura do defensor?' }],
          effect: { op: 'tap', what: { target: 0 } },
        },
        equip('{2}'),
      ],
      { manualText: ['Se a criatura virada tiver mais poder, marcadores +1/+1 na equipada iguais à diferença (manual).'] },
    ),
  },

  "Conqueror's Flail": {
    oracleText:
      'Equipped creature gets +1/+1 for each color among permanents you control.\nAs long as this Equipment is attached to a creature, your opponents can\'t cast spells during your turn.\nEquip {2}',
    script: s([equip('{2}')], {
      manualText: ['A equipada recebe +1/+1 por cor entre os seus permanentes (manual).', 'Equipado a uma criatura: oponentes não conjuram mágicas no seu turno (manual).'],
    }),
  },

  'Darksteel Plate': {
    oracleText: 'Indestructible\nEquipped creature has indestructible.\nEquip {2}',
    script: s([equipped(0, 0, ['indestructible']), equip('{2}')]),
  },

  'Genji Glove': {
    oracleText:
      "Equipped creature has double strike.\nWhenever equipped creature attacks, if it's the first combat phase of the turn, untap it. After this phase, there is an additional combat phase.\nEquip {3}",
    script: s([
      equipped(0, 0, ['double strike']),
      {
        kind: 'triggered',
        trigger: { on: 'attacks', which: { hostOfSelf: true } },
        condition: { kind: 'firstCombat' },
        effect: { op: 'sequence', effects: [{ op: 'untap', what: 'subject' }, { op: 'extraCombat' }] },
      },
      equip('{3}'),
    ]),
  },

  'Hammer of Nazahn': {
    oracleText:
      'Whenever Hammer of Nazahn or another Equipment you control enters, you may attach that Equipment to target creature you control.\nEquipped creature gets +2/+0 and has indestructible.\nEquip {4}',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'entersBattlefield', which: equipmentYouControl },
        targets: [{ kind: 'object', selector: creatureYouControl, prompt: 'anexar a qual criatura?' }],
        effect: mayAttach('subject', { target: 0 }),
      },
      equipped(2, 0, ['indestructible']),
      equip('{4}'),
    ]),
  },

  "Hero's Blade": {
    oracleText:
      'Equipped creature gets +3/+2.\nWhenever a legendary creature you control enters, you may attach this Equipment to it.\nEquip {4} ({4}: Attach to target creature you control. Equip only as a sorcery.)',
    script: s([
      equipped(3, 2),
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { ...creatureYouControl, supertypes: ['Legendary'] } }, effect: mayAttach('self', 'subject') },
      equip('{4}'),
    ]),
  },

  "Hero's Heirloom": {
    oracleText: 'Equipped creature gets +2/+1.\nAs long as equipped creature is legendary, it has trample and haste.\nEquip {2}',
    script: s([equipped(2, 1), { kind: 'static', applies: { hostOfSelf: true, supertypes: ['Legendary'] }, keywords: ['trample', 'haste'] }, equip('{2}')]),
  },

  'Lightning Greaves': {
    oracleText: "Equipped creature has haste and shroud. (It can't be the target of spells or abilities.)\nEquip {0}",
    script: s([equipped(0, 0, ['haste', 'shroud']), equip('{0}')]),
  },

  'Summoning Materia': {
    oracleText:
      'You may look at the top card of your library any time.\nAs long as this Equipment is attached to a creature, you may cast creature spells from the top of your library.\nEquipped creature gets +2/+2 and has vigilance and "{T}: Add {G}."\nEquip {2}',
    script: s([equipped(2, 2, ['vigilance']), equip('{2}')], {
      manualText: [
        'Você pode olhar o topo do grimório a qualquer momento; equipado, conjura criaturas do topo (manual).',
        'A equipada tem "{T}: adicione {G}" — mana não tem contorno manual, fica de fora.',
      ],
      assists: [{ label: 'olhar o topo', steps: [{ do: 'lookTop', count: 1 }] }],
    }),
  },

  'Swiftfoot Boots': {
    oracleText:
      "Equipped creature has hexproof and haste. (It can't be the target of spells or abilities your opponents control. It can attack and {T} no matter when it came under your control.)\nEquip {1} ({1}: Attach to target creature you control. Equip only as a sorcery.)",
    script: s([equipped(0, 0, ['hexproof', 'haste']), equip('{1}')]),
  },

  'Sword of Feast and Famine': {
    oracleText:
      'Equipped creature gets +2/+2 and has protection from black and from green.\nWhenever equipped creature deals combat damage to a player, that player discards a card and you untap all lands you control.\nEquip {2}',
    script: s(
      [
        equipped(2, 2),
        {
          kind: 'triggered',
          trigger: { on: 'dealsCombatDamage', which: { hostOfSelf: true } },
          effect: {
            op: 'sequence',
            effects: [
              { op: 'discard', player: 'subjectPlayer', count: 1 },
              { op: 'untap', what: { each: { types: ['Land'], controller: 'you' } } },
            ],
          },
        },
        equip('{2}'),
      ],
      { manualText: ['Proteção contra preto e contra verde (manual).'] },
    ),
  },

  'Sword of the Animist': {
    oracleText:
      'Equipped creature gets +1/+1.\nWhenever equipped creature attacks, you may search your library for a basic land card, put it onto the battlefield tapped, then shuffle.\nEquip {2}',
    script: s([equipped(1, 1), { kind: 'triggered', trigger: { on: 'attacks', which: { hostOfSelf: true } }, effect: tutor(BASIC_LAND, 'battlefield', true) }, equip('{2}')]),
  },

  'The Reaver Cleaver': {
    oracleText:
      'Equipped creature gets +1/+1 and has trample and "Whenever this creature deals combat damage to a player or planeswalker, create that many Treasure tokens."\nEquip {3}',
    script: s(
      [
        equipped(1, 1, ['trample']),
        { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { hostOfSelf: true } }, effect: make(TREASURE_TOKEN, 'eventAmount') },
        equip('{3}'),
      ],
      { manualText: ['Dano de combate a um planeswalker também cria Tesouros (manual).'] },
    ),
  },

  "Trailblazer's Boots": {
    oracleText: "Equipped creature has nonbasic landwalk. (It can't be blocked as long as defending player controls a nonbasic land.)\nEquip {2}",
    script: s([equip('{2}')], { manualText: ['A equipada não pode ser bloqueada se o defensor controla terreno não básico (manual).'] }),
  },

  'Wrecking Ball Arm': {
    oracleText:
      'Equipped creature has base power and toughness 7/7 and can\'t be blocked by creatures with power 2 or less.\nEquip legendary creature {3}\nEquip {7}',
    script: s([equip('{3}', { supertypes: ['Legendary'] }), equip('{7}')], {
      manualText: ['A equipada tem poder e resistência base 7/7 e não pode ser bloqueada por criaturas de poder 2 ou menos (manual).'],
    }),
  },

  'Inspiring Statuary': {
    oracleText: "Nonartifact spells you cast have improvise. (Your artifacts can help cast those spells. Each artifact you tap after you're done activating mana abilities pays for {1}.)",
    script: s([], { manualText: ['Improvisar: artefatos virados pagam {1} das suas mágicas que não são artefato (manual).'] }),
  },

  // --- Creatures -----------------------------------------------------------

  'Aerith, Last Ancient': {
    oracleText:
      'Lifelink\nRaise — At the beginning of your end step, if you gained life this turn, return target creature card from your graveyard to your hand. If you gained 7 or more life this turn, return that card to the battlefield instead.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'endStep', whose: 'you' },
        condition: { kind: 'compare', left: 'lifeGainedThisTurn', op: '>=', right: 1 },
        targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Creature'] } }],
        effect: {
          op: 'conditional',
          if: { kind: 'compare', left: 'lifeGainedThisTurn', op: '>=', right: 7 },
          then: { op: 'move', what: { target: 0 }, to: 'battlefield' },
          else: { op: 'move', what: { target: 0 }, to: 'hand' },
        },
      },
    ]),
  },

  'Akiri, Fearless Voyager': {
    oracleText:
      'Whenever you attack a player with one or more equipped creatures, draw a card.\n{W}: You may unattach an Equipment from a creature you control. If you do, tap that creature and it gains indestructible until end of turn.',
    note: 'attacking only planeswalkers with equipped creatures still draws',
    script: s([{ kind: 'triggered', trigger: { on: 'attacks', which: { oneOrMore: { ...creatureYouControl, equipped: true } } }, effect: draw(1) }], {
      manualText: ['{W}: desanexe um equipamento de uma criatura sua; se o fizer, vire-a e ela ganha indestrutível até o fim do turno (manual).'],
    }),
  },

  'Barret, Avalanche Leader': {
    oracleText:
      'Reach\nAvalanche! — Whenever an Equipment you control enters, create a 2/2 red Rebel creature token.\nAt the beginning of combat on your turn, attach up to one target Equipment you control to target Rebel you control.',
    script: s([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: equipmentYouControl }, effect: make(REBEL) },
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfCombat', whose: 'you' },
        targets: [
          { kind: 'object', selector: equipmentYouControl, prompt: 'qual equipamento?' },
          { kind: 'object', selector: { ...creatureYouControl, subtypes: ['Rebel'] }, prompt: 'para qual Rebelde?' },
        ],
        effect: mayAttach({ target: 0 }, { target: 1 }),
      },
    ]),
  },

  'Bastion Protector': {
    oracleText: 'Commander creatures you control get +2/+2 and have indestructible.',
    script: s([{ kind: 'static', applies: { ...creatureYouControl, commander: true }, power: 2, toughness: 2, keywords: ['indestructible'] }]),
  },

  'Bugenhagen, Wise Elder': {
    oracleText: 'Reach\nAt the beginning of your upkeep, if you control a creature with power 7 or greater, draw a card.\n{T}: Add one mana of any color.',
    script: s([
      {
        kind: 'triggered',
        trigger: { on: 'beginningOfUpkeep', whose: 'you' },
        condition: { kind: 'compare', left: { count: { ...creatureYouControl, minPower: 7 } }, op: '>=', right: 1 },
        effect: draw(1),
      },
      { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }] },
    ]),
  },

  'Cid, Freeflier Pilot': {
    oracleText:
      'Equipment and Vehicle spells you cast cost {1} less to cast.\nJump — During your turn, Cid has flying.\n{2}, {T}: Return target Equipment or Vehicle card from your graveyard to your hand.',
    script: s(
      [
        { kind: 'static', applies: { isSelf: true }, keywords: ['flying'], condition: { kind: 'yourTurn' } },
        {
          kind: 'activated',
          cost: { mana: '{2}', tap: true },
          targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', subtypes: ['Equipment', 'Vehicle'] } }],
          effect: { op: 'move', what: { target: 0 }, to: 'hand' },
        },
      ],
      { manualText: ['Mágicas de Equipamento e Veículo custam {1} a menos (manual).'] },
    ),
  },

  'Cloud, Midgar Mercenary': {
    oracleText:
      'When Cloud enters, search your library for an Equipment card, reveal it, put it into your hand, then shuffle.\nAs long as Cloud is equipped, if a triggered ability of Cloud or an Equipment attached to it triggers, that ability triggers an additional time.',
    script: s([etb(tutor(EQUIPMENT))], {
      manualText: ['Equipado: habilidades disparadas do Cloud e dos equipamentos anexados disparam uma vez a mais (manual).'],
    }),
  },

  "Cloud, Planet's Champion": {
    oracleText:
      'During your turn, as long as Cloud is equipped, it has double strike and indestructible. (This creature deals both first-strike and regular combat damage. Damage and effects that say "destroy" don\'t destroy this creature.)\nEquip abilities you activate that target Cloud cost {2} less to activate.',
    script: s([{ kind: 'static', applies: { isSelf: true, equipped: true }, keywords: ['double strike', 'indestructible'], condition: { kind: 'yourTurn' } }], {
      manualText: ['Equipar mirando o Cloud custa {2} a menos (manual).'],
    }),
  },

  'Danitha Capashen, Paragon': {
    oracleText: 'First strike, vigilance, lifelink\nAura and Equipment spells you cast cost {1} less to cast.',
    script: s([], { manualText: ['Mágicas de Aura e Equipamento custam {1} a menos (manual).'] }),
  },

  'Firion, Wild Rose Warrior': {
    oracleText:
      'Equipped creatures you control have haste.\nWhenever a nontoken Equipment you control enters, create a token that\'s a copy of it, except it has "This Equipment\'s equip abilities cost {2} less to activate." Sacrifice that token at the beginning of the next upkeep.',
    script: s([{ kind: 'static', applies: { ...creatureYouControl, equipped: true }, keywords: ['haste'] }], {
      manualText: ['Equipamento não-ficha entrando: ficha cópia dele com equipar {2} a menos, sacrificada na próxima manutenção (manual).'],
    }),
  },

  Helitrooper: {
    oracleText:
      'Flying\nWhenever this creature attacks, another target attacking creature gains flying until end of turn.\nEquip abilities you activate that target this creature cost {2} less to activate.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: 'self' },
          targets: [{ kind: 'object', selector: { types: ['Creature'], attacking: true, excludeSelf: true } }],
          effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['flying'] },
        },
      ],
      { manualText: ['Equipar mirando esta criatura custa {2} a menos (manual).'] },
    ),
  },

  'Professional Face-Breaker': {
    oracleText:
      'Menace\nWhenever one or more creatures you control deal combat damage to a player, create a Treasure token.\nSacrifice a Treasure: Exile the top card of your library. You may play that card this turn.',
    script: s([
      { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { oneOrMore: creatureYouControl } }, effect: make(TREASURE_TOKEN) },
      {
        kind: 'activated',
        cost: { sacrifice: { what: { subtypes: ['Treasure'], controller: 'you' }, count: 1 } },
        effect: { op: 'exileTop', player: 'controller', count: 1, mayPlay: 'endOfTurn' },
      },
    ]),
  },

  'Professor Hojo': {
    oracleText:
      'The first activated ability you activate during your turn that targets a creature you control costs {2} less to activate.\nWhenever one or more creatures you control become the target of an activated ability, draw a card. This ability triggers only once each turn.',
    script: manual(
      [
        'A primeira habilidade ativada no seu turno mirando criatura sua custa {2} a menos.',
        'Uma vez por turno, quando criaturas suas viram alvo de habilidade ativada: compre um card.',
      ],
      [{ label: 'comprar 1', steps: [{ do: 'draw', count: 1 }] }],
    ),
  },

  'Puresteel Paladin': {
    oracleText: 'Whenever an Equipment you control enters, you may draw a card.\nMetalcraft — Equipment you control have equip {0} as long as you control three or more artifacts.',
    script: s([{ kind: 'triggered', trigger: { on: 'entersBattlefield', which: equipmentYouControl }, effect: { op: 'optional', prompt: 'Comprar um card?', then: draw(1) } }], {
      manualText: ['Metalcraft: com três ou mais artefatos, seus equipamentos têm equipar {0} (manual).'],
    }),
  },

  'Red XIII, Proud Warrior': {
    oracleText:
      'Vigilance, trample\nOther modified creatures you control have vigilance and trample. (Equipment, Auras you control, and counters are modifications.)\nCosmo Memory — When Red XIII enters, return target Aura or Equipment card from your graveyard to your hand.',
    script: s([
      { kind: 'static', applies: { ...creatureYouControl, modified: true, excludeSelf: true }, keywords: ['vigilance', 'trample'] },
      etb({ op: 'move', what: { target: 0 }, to: 'hand' }, { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', subtypes: ['Aura', 'Equipment'] } }] }),
    ]),
  },

  'Sephiroth, Fallen Hero': {
    oracleText:
      'Jenova Cells — Whenever Sephiroth attacks, you may put a cell counter on target creature. Until end of turn, each modified creature you control has base power and toughness 7/5. (Equipment, Auras you control, and counters are modifications.)\nThe Reunion — {3}, Sacrifice a modified creature: Return this card from your graveyard to the battlefield tapped.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'attacks', which: 'self' },
          targets: [{ kind: 'object', selector: { types: ['Creature'] }, prompt: 'marcador de célula em qual criatura?' }],
          effect: { op: 'optional', prompt: 'Pôr um marcador de célula?', then: { op: 'addCounters', what: { target: 0 }, counter: 'cell', count: 1 } },
        },
        {
          kind: 'activated',
          zone: 'graveyard',
          cost: { mana: '{3}', sacrifice: { what: { ...creatureYouControl, modified: true }, count: 1 } },
          effect: { op: 'move', what: 'self', to: 'battlefield', tapped: true },
        },
      ],
      { manualText: ['Ao atacar: até o fim do turno, cada criatura modificada sua tem poder e resistência base 7/5 (manual).'] },
    ),
  },

  'Sram, Senior Edificer': {
    oracleText: 'Whenever you cast an Aura, Equipment, or Vehicle spell, draw a card.',
    script: s([{ kind: 'triggered', trigger: { on: 'castSpell', which: { subtypes: ['Aura', 'Equipment', 'Vehicle'] }, by: 'you' }, effect: draw(1) }]),
  },

  'Stoneforge Mystic': {
    oracleText:
      'When this creature enters, you may search your library for an Equipment card, reveal it, put it into your hand, then shuffle.\n{1}{W}, {T}: You may put an Equipment card from your hand onto the battlefield.',
    script: s([
      etb(tutor(EQUIPMENT)),
      {
        kind: 'activated',
        cost: { mana: '{1}{W}', tap: true },
        effect: { op: 'choose', from: { inZone: 'hand', of: 'controller' }, filter: EQUIPMENT, min: 0, max: 1, to: 'battlefield', prompt: 'pôr qual equipamento no campo?' },
      },
    ]),
  },

  'Tifa, Martial Artist': {
    oracleText:
      "Melee (Whenever this creature attacks, it gets +1/+1 until end of turn for each opponent you attacked this combat.)\nWhenever one or more creatures you control with power 7 or greater deal combat damage to a player, untap all creatures you control. If it's the first combat phase of your turn, there is an additional combat phase after this phase.",
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'dealsCombatDamage', which: { oneOrMore: { ...creatureYouControl, minPower: 7 } } },
          effect: {
            op: 'sequence',
            effects: [
              { op: 'untap', what: { each: creatureYouControl } },
              { op: 'conditional', if: { kind: 'firstCombat' }, then: { op: 'conditional', if: { kind: 'yourTurn' }, then: { op: 'extraCombat' } } },
            ],
          },
        },
      ],
      {
        manualText: ['Melee: ao atacar, +1/+1 até o fim do turno por oponente atacado neste combate (manual).'],
        assists: [{ label: 'melee +1/+1', steps: [{ do: 'modifySelf', power: 1, toughness: 1, untilEndOfTurn: true, note: 'melee' }] }],
      },
    ),
  },

  'Vincent, Vengeful Atoner': {
    oracleText:
      "Menace\nWhenever one or more creatures you control deal combat damage to a player, put a +1/+1 counter on Vincent.\nChaos — Whenever Vincent deals combat damage to an opponent, it deals that much damage to each other opponent if Vincent's power is 7 or greater.",
    script: s([
      { kind: 'triggered', trigger: { on: 'dealsCombatDamage', which: { oneOrMore: creatureYouControl } }, effect: { op: 'addCounters', what: 'self', counter: '+1/+1', count: 1 } },
      {
        kind: 'triggered',
        trigger: { on: 'dealsCombatDamage', which: 'self' },
        effect: {
          op: 'conditional',
          if: { kind: 'compare', left: { powerOf: 'self' }, op: '>=', right: 7 },
          then: { op: 'dealDamage', amount: 'eventAmount', to: 'otherOpponents' },
        },
      },
    ]),
  },

  'Yuffie, Materia Hunter': {
    oracleText:
      'Ninjutsu {1}{R} ({1}{R}, Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand tapped and attacking.)\nWhen Yuffie enters, gain control of target noncreature artifact for as long as you control Yuffie. Then you may attach an Equipment you control to Yuffie.',
    script: s([], {
      manualText: [
        'Ninjutsu {1}{R}: devolva um atacante não bloqueado à mão e ponha a Yuffie virada e atacando (manual).',
        'Ao entrar: ganhe o controle de um artefato não-criatura enquanto controlar a Yuffie; depois pode anexar um equipamento seu a ela (manual).',
      ],
    }),
  },

  'Zack Fair': {
    oracleText:
      "Zack Fair enters with a +1/+1 counter on it.\n{1}, Sacrifice Zack Fair: Target creature you control gains indestructible until end of turn. Put Zack Fair's counters on that creature and attach an Equipment that was attached to Zack Fair to that creature.",
    script: s(
      [
        { kind: 'entersWithCounters', counter: '+1/+1', count: 1 },
        {
          kind: 'activated',
          cost: { mana: '{1}', sacrificeSelf: true },
          targets: [{ kind: 'object', selector: creatureYouControl }],
          effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, keywords: ['indestructible'] },
        },
      ],
      { manualText: ['Ponha os marcadores do Zack na criatura e anexe a ela um equipamento que estava no Zack (manual).'] },
    ),
  },

  // --- Enchantments --------------------------------------------------------

  'Fighter Class': {
    oracleText:
      '(Gain the next level as a sorcery to add its ability.)\nWhen this Class enters, search your library for an Equipment card, reveal it, put it into your hand, then shuffle.\n{1}{R}{W}: Level 2\nEquip abilities you activate cost {2} less to activate.\n{3}{R}{W}: Level 3\nWhenever a creature you control attacks, up to one target creature blocks it this combat if able.',
    script: s([etb(tutor(EQUIPMENT))], {
      manualText: ['{1}{R}{W}: nível 2 — equipar custa {2} a menos.', '{3}{R}{W}: nível 3 — criatura sua atacando: até uma criatura alvo a bloqueia se puder (manual).'],
      assists: [{ label: 'subir de nível', steps: [{ do: 'counters', counter: 'level', delta: 1 }] }],
    }),
  },

  'Forge Anew': {
    oracleText:
      'When this enchantment enters, return target Equipment card from your graveyard to the battlefield.\nDuring your turn, you may activate equip abilities any time you could cast an instant.\nYou may pay {0} rather than pay the equip cost of the first equip ability you activate during each of your turns.',
    script: s([etb({ op: 'move', what: { target: 0 }, to: 'battlefield' }, { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', subtypes: ['Equipment'] } }] })], {
      manualText: ['No seu turno, equipar em velocidade de instantâneo; o primeiro equipar de cada turno seu pode custar {0} (manual).'],
    }),
  },

  "Sigarda's Aid": {
    oracleText: 'You may cast Aura and Equipment spells as though they had flash.\nWhenever an Equipment you control enters, you may attach it to target creature you control.',
    script: s(
      [
        {
          kind: 'triggered',
          trigger: { on: 'entersBattlefield', which: equipmentYouControl },
          targets: [{ kind: 'object', selector: creatureYouControl, prompt: 'anexar a qual criatura?' }],
          effect: mayAttach('subject', { target: 0 }),
        },
      ],
      { manualText: ['Auras e Equipamentos podem ser conjurados como se tivessem lampejo (manual).'] },
    ),
  },

  // --- Instants and sorceries ---------------------------------------------

  'Chaos Warp': {
    oracleText:
      "The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it's a permanent card, they put it onto the battlefield.",
    script: s(
      [
        spell(
          {
            op: 'sequence',
            effects: [
              { op: 'move', what: { target: 0 }, to: 'library' },
              { op: 'shuffle', player: { controllerOf: 0 } },
            ],
          },
          { targets: [{ kind: 'object', selector: {} }] },
        ),
      ],
      { manualText: ['O dono revela o topo do grimório; se for um card de permanente, ele o põe no campo (manual).'] },
    ),
  },

  'Clever Concealment': {
    oracleText:
      "Convoke (Your creatures can help cast this spell. Each creature you tap while casting this spell pays for {1} or one mana of that creature's color.)\nAny number of target nonland permanents you control phase out. (Treat them and anything attached to them as though they don't exist until your next turn.)",
    script: manual(['Convocar; quaisquer permanentes seus que não sejam terreno entram em fase (somem até o seu próximo turno).']),
  },

  "Cloud's Limit Break": {
    oracleText:
      'Tiered (Choose one additional cost.)\n• Cross-Slash — {0} — Destroy target tapped creature.\n• Blade Beam — {1} — Destroy any number of target tapped creatures with different controllers.\n• Omnislash — {3}{W} — Destroy all tapped creatures.',
    script: manual(['Escolha um nível e pague o custo: destrua uma criatura virada, criaturas viradas de controladores diferentes, ou todas as criaturas viradas.']),
  },

  Dispatch: {
    oracleText: 'Tap target creature.\nMetalcraft — If you control three or more artifacts, exile that creature.',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'tap', what: { target: 0 } },
            { op: 'conditional', if: { kind: 'compare', left: { count: { types: ['Artifact'], controller: 'you' } }, op: '>=', right: 3 }, then: { op: 'exile', what: { target: 0 } } },
          ],
        },
        { targets: [{ kind: 'object', selector: { types: ['Creature'] } }] },
      ),
    ]),
  },

  'Heroic Intervention': {
    oracleText: 'Permanents you control gain hexproof and indestructible until end of turn.',
    script: s([spell({ op: 'pump', what: { each: { controller: 'you' } }, power: 0, toughness: 0, keywords: ['hexproof', 'indestructible'] })]),
  },

  'Path to Exile': {
    oracleText: 'Exile target creature. Its controller may search their library for a basic land card, put that card onto the battlefield tapped, then shuffle.',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'exile', what: { target: 0 } },
            { op: 'searchLibrary', player: { controllerOf: 0 }, filter: BASIC_LAND, count: 1, to: 'battlefield', tapped: true },
          ],
        },
        { targets: [{ kind: 'object', selector: { types: ['Creature'] } }] },
      ),
    ]),
  },

  'Swords to Plowshares': {
    oracleText: 'Exile target creature. Its controller gains life equal to its power.',
    script: s([
      spell(
        {
          op: 'sequence',
          effects: [
            { op: 'exile', what: { target: 0 } },
            { op: 'gainLife', player: { controllerOf: 0 }, amount: { powerOf: { target: 0 } } },
          ],
        },
        { targets: [{ kind: 'object', selector: { types: ['Creature'] } }] },
      ),
    ]),
  },

  'Ultimate Magic: Holy': {
    oracleText:
      'Permanents you control gain indestructible until end of turn. If this spell was cast from exile, prevent all damage that would be dealt to you this turn.\nForetell {2}{W} (During your turn, you may pay {2} and exile this card from your hand face down. Cast it on a later turn for its foretell cost.)',
    script: s([spell({ op: 'pump', what: { each: { controller: 'you' } }, power: 0, toughness: 0, keywords: ['indestructible'] })], {
      manualText: ['Prenunciar {2}{W}; conjurada do exílio, previna todo dano que seria causado a você neste turno (manual).'],
    }),
  },

  'Austere Command': {
    oracleText:
      'Choose two —\n• Destroy all artifacts.\n• Destroy all enchantments.\n• Destroy all creatures with mana value 3 or less.\n• Destroy all creatures with mana value 4 or greater.',
    script: s([
      modal(2, 2, [
        mode('destrua os artefatos', { op: 'destroy', what: { each: { types: ['Artifact'] } } }),
        mode('destrua os encantamentos', { op: 'destroy', what: { each: { types: ['Enchantment'] } } }),
        mode('destrua as criaturas de valor 3 ou menos', { op: 'destroy', what: { each: { types: ['Creature'], maxManaValue: 3 } } }),
        mode('destrua as criaturas de valor 4 ou mais', { op: 'destroy', what: { each: { types: ['Creature'], minManaValue: 4 } } }),
      ]),
    ]),
  },

  Cultivate: {
    oracleText:
      'Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.',
    note: 'A single search with dependent destinations and reveal is not supported by the current public decision; do not approximate with two searches.',
    script: manual(['Busque até dois terrenos básicos e revele-os. Coloque um no campo virado e o outro na mão; se encontrar só um, coloque-o no campo virado. Embaralhe uma única vez ao final (resolução manual).']),
  },

  "Nature's Lore": {
    oracleText: 'Search your library for a Forest card, put that card onto the battlefield, then shuffle.',
    script: s([spell(tutor({ subtypes: ['Forest'] }, 'battlefield'))]),
  },

  'Rampant Growth': {
    oracleText: 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.',
    script: s([spell(tutor(BASIC_LAND, 'battlefield', true))]),
  },

  "Steelshaper's Gift": {
    oracleText: 'Search your library for an Equipment card, reveal that card, put it into your hand, then shuffle.',
    script: s([spell(tutor(EQUIPMENT))]),
  },

  'Unfinished Business': {
    oracleText:
      'Return target creature card from your graveyard to the battlefield, then return up to two target Aura and/or Equipment cards from your graveyard to the battlefield attached to that creature. (If the Auras can\'t enchant that creature, they remain in your graveyard.)',
    script: s(
      [
        spell(
          {
            op: 'sequence',
            effects: [
              { op: 'move', what: { target: 0 }, to: 'battlefield' },
              { op: 'choose', from: { inZone: 'graveyard', of: 'controller' }, filter: { subtypes: ['Aura', 'Equipment'] }, min: 0, max: 2, to: 'battlefield', prompt: 'devolver até dois Auras/Equipamentos' },
            ],
          },
          { targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Creature'] } }] },
        ),
      ],
      { manualText: ['Anexe as Auras e os Equipamentos devolvidos à criatura devolvida (manual).'] },
    ),
  },

  Vandalblast: {
    oracleText: 'Destroy target artifact you don\'t control.\nOverload {4}{R} (You may cast this spell for its overload cost. If you do, change "target" in its text to "each.")',
    script: s([spell({ op: 'destroy', what: { target: 0 } }, { targets: [{ kind: 'object', selector: { types: ['Artifact'], controller: 'opponent' } }] })], {
      manualText: ['Sobrecarga {4}{R}: destrua cada artefato que você não controla (manual).'],
    }),
  },

  'Vanquish the Horde': {
    oracleText: 'This spell costs {1} less to cast for each creature on the battlefield.\nDestroy all creatures.',
    script: s([spell({ op: 'destroy', what: { each: { types: ['Creature'] } } })], { manualText: ['Custa {1} a menos por criatura no campo (manual).'] }),
  },
};
