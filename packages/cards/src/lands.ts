/**
 * Nonbasic lands of the friends' decks (ADR-028). Mana is the one part of a
 * card nobody can do by hand — there is no `manual.addMana` — so a land the
 * engine can't tap is a dead card. That makes a PARTIAL land script worth
 * shipping, as long as what it leaves out is said in `manualText`: the mana
 * and the "enters tapped" are automated, a hideaway or an ETB exile stays with
 * the table.
 *
 * Still dead, each for a reason of its own:
 * - Cabal Coffers ("{2}, {T}: Add {B} for each Swamp you control") and
 *   Nykthos's devotion mode: `ManaYield.amount` is a number, never a count.
 * - The hybrid-cost filter modes of Fire-Lit Thicket, Rugged Prairie and
 *   Twilight Mire: a mana ability's own cost may only be generic; these tap
 *   for `{C}` only.
 * - Myriad Landscape: its search requires two basics sharing a land type.
 * - Cavern of Souls, Secluded Courtyard: mana that can only be spent on some
 *   spells has nowhere to live without a pool; they tap for `{C}` only.
 */
import type { Ability, Color, Condition, Effect, FaceScript, ManaType } from '@mtg-runner/engine';
import type { ScriptEntry } from './scripts';

const tapFor = (types: ManaType[]): Ability => ({ kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types }] });

const COLORLESS = tapFor(['C']);

const article = (word: string) => (/^[AEIOU]/.test(word) ? `an ${word}` : `a ${word}`);

/** `{T}: Add {R}.`, `{T}: Add {R} or {W}.`, `{T}: Add {U}, {R}, or {W}.` */
function addText(colors: Color[]): string {
  const sym = colors.map((c) => `{${c}}`);
  if (sym.length === 1) return `{T}: Add ${sym[0]}.`;
  if (sym.length === 2) return `{T}: Add ${sym[0]} or ${sym[1]}.`;
  return `{T}: Add ${sym.slice(0, -1).join(', ')}, or ${sym.at(-1)}.`;
}

const controlsAny = (subtypes: string[]): Condition => ({
  kind: 'compare',
  left: { count: { controller: 'you', subtypes } },
  op: '>=',
  right: 1,
});

const ENTERS_TAPPED: Ability = { kind: 'entersTapped' };
const THIS_ENTERS_TAPPED = 'This land enters tapped.';

const script = (abilities: Ability[], manualText?: string[]): FaceScript => ({ abilities, ...(manualText ? { manualText } : {}) });

/** "This land enters tapped unless you control a Swamp or a Forest." */
const checkland = (basics: [string, string], colors: [Color, Color]): ScriptEntry => ({
  oracleText: `This land enters tapped unless you control ${article(basics[0])} or ${article(basics[1])}.\n${addText(colors)}`,
  script: script([{ kind: 'entersTapped', unless: controlsAny(basics) }, tapFor(colors)]),
});

/** `{T}: Add {C}.` / `{T}: Add {R} or {W}. This land deals 1 damage to you.` */
const painland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `{T}: Add {C}.\n${addText(colors).slice(0, -1)}. This land deals 1 damage to you.`,
  script: script([
    COLORLESS,
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: colors }], sideEffect: { op: 'dealDamage', amount: 1, to: 'controller' } },
  ]),
});

/** Battle lands carry their basic types; only the entry needs a script. */
const battleland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `(${addText(colors)})\nThis land enters tapped unless you control two or more basic lands.`,
  script: script([
    {
      kind: 'entersTapped',
      unless: { kind: 'compare', left: { count: { controller: 'you', types: ['Land'], supertypes: ['Basic'] } }, op: '>=', right: 2 },
    },
  ]),
});

const shockland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `(${addText(colors)})\nAs this land enters, you may pay 2 life. If you don't, it enters tapped.`,
  script: script([{ kind: 'entersTapped', orPayLife: 2 }]),
});

const snarl = (basics: [string, string], colors: [Color, Color]): ScriptEntry => ({
  oracleText: `As this land enters, you may reveal ${article(basics[0])} or ${basics[1]} card from your hand. If you don't, this land enters tapped.\n${addText(colors)}`,
  script: script([{ kind: 'entersTapped', orReveal: { subtypes: basics } }, tapFor(colors)]),
});

const slowland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `This land enters tapped unless you control two or more other lands.\n${addText(colors)}`,
  script: script([
    { kind: 'entersTapped', unless: { kind: 'compare', left: { count: { controller: 'you', types: ['Land'] } }, op: '>=', right: 2 } },
    tapFor(colors),
  ]),
});

/** "This land enters tapped unless you have two or more opponents." — untapped at the table of four. */
const crowdland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `This land enters tapped unless you have two or more opponents.\n${addText(colors)}`,
  script: script([{ kind: 'entersTapped', unless: { kind: 'compare', left: 'opponents', op: '>=', right: 2 } }, tapFor(colors)]),
});

/** Typed duals that enter tapped and cycle. */
const cyclingDual = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `(${addText(colors)})\n${THIS_ENTERS_TAPPED}\nCycling {2} ({2}, Discard this card: Draw a card.)`,
  script: script([ENTERS_TAPPED], ['Reciclar {2}: descarte-a e compre um card (manual).']),
});

const triland = (colors: [Color, Color, Color]): ScriptEntry => ({
  oracleText: `${THIS_ENTERS_TAPPED}\n${addText(colors)}`,
  script: script([ENTERS_TAPPED, tapFor(colors)]),
});

const bounceland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `${THIS_ENTERS_TAPPED}\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {${colors[0]}}{${colors[1]}}.`,
  script: script([
    ENTERS_TAPPED,
    {
      kind: 'triggered',
      trigger: { on: 'entersBattlefield', which: 'self' },
      effect: { op: 'choose', from: { each: { types: ['Land'], controller: 'you' } }, min: 1, max: 1, to: 'hand', prompt: 'terreno para voltar à mão' },
    },
    { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: [colors[0]] }, { amount: 1, types: [colors[1]] }] },
  ]),
});

const taintedland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `{T}: Add {C}.\n${addText(colors).slice(0, -1)}. Activate only if you control a Swamp.`,
  script: script([COLORLESS, { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: colors }], requires: controlsAny(['Swamp']) }]),
});

/** `{1}, {T}: Add {R}{G}.` */
const filterland = (colors: [Color, Color]): ScriptEntry => ({
  oracleText: `{1}, {T}: Add {${colors[0]}}{${colors[1]}}.`,
  script: script([{ kind: 'mana', cost: { tap: true, mana: '{1}' }, produces: [{ amount: 1, types: [colors[0]] }, { amount: 1, types: [colors[1]] }] }]),
});

/** `{T}: Add {C}.` plus text that stays manual. */
const colorlessPlus = (oracleText: string, manualText: string[]): ScriptEntry => ({
  oracleText,
  script: script([COLORLESS], manualText),
});

const gainLife = (amount: number): Effect => ({ op: 'gainLife', player: 'controller', amount });

/** "{T}, [Pay 1 life,] Sacrifice this land: Search your library for a Swamp or Mountain card, put it onto the battlefield, then shuffle." */
const fetchFor = (basics: [string, string], cost: { life?: number }): Ability => ({
  kind: 'activated',
  cost: { tap: true, sacrificeSelf: true, ...cost },
  effect: { op: 'searchLibrary', filter: { types: ['Land'], subtypes: basics }, count: 1, to: 'battlefield' },
});

const fetchland = (basics: [string, string]): ScriptEntry => ({
  oracleText: `{T}, Pay 1 life, Sacrifice this land: Search your library for ${article(basics[0])} or ${basics[1]} card, put it onto the battlefield, then shuffle.`,
  script: script([fetchFor(basics, { life: 1 })]),
});

const wilds = (): ScriptEntry => ({
  oracleText: '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
  script: script([
    {
      kind: 'activated',
      cost: { tap: true, sacrificeSelf: true },
      effect: { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true },
    },
  ]),
});

/** The sacrifice creates its own untargeted reflexive trigger, with a response window. */
const familyLand = (basics: string[]): Ability[] => [{
  kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' },
  effect: { op: 'sacrificeSelf', whenYouDo: { op: 'sequence', effects: [
    { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'], subtypes: basics }, count: 1, to: 'battlefield', tapped: true },
    { op: 'gainLife', player: 'controller', amount: 1 },
  ] } },
}];

export const LAND_SCRIPTS: Record<string, ScriptEntry> = {
  'Cabaretti Courtyard': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Mountain, Forest, or Plains card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: script(familyLand(['Mountain', 'Forest', 'Plains'])),
  },

  'Maestros Theater': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: script(familyLand(['Island', 'Swamp', 'Mountain'])),
  },

  'Riveteers Overlook': {
    oracleText:
      'When this land enters, sacrifice it. When you do, search your library for a basic Swamp, Mountain, or Forest card, put it onto the battlefield tapped, then shuffle and you gain 1 life.',
    script: script(familyLand(['Swamp', 'Mountain', 'Forest'])),
  },


  // --- checklands -----------------------------------------------------------
  'Clifftop Retreat': checkland(['Mountain', 'Plains'], ['R', 'W']),
  'Dragonskull Summit': checkland(['Swamp', 'Mountain'], ['B', 'R']),
  'Glacial Fortress': checkland(['Plains', 'Island'], ['W', 'U']),
  'Rootbound Crag': checkland(['Mountain', 'Forest'], ['R', 'G']),
  'Sulfur Falls': checkland(['Island', 'Mountain'], ['U', 'R']),
  'Sunpetal Grove': checkland(['Forest', 'Plains'], ['G', 'W']),
  'Woodland Cemetery': checkland(['Swamp', 'Forest'], ['B', 'G']),

  // --- painlands ------------------------------------------------------------
  'Battlefield Forge': painland(['R', 'W']),
  Brushland: painland(['G', 'W']),
  'Karplusan Forest': painland(['R', 'G']),
  'Llanowar Wastes': painland(['B', 'G']),
  'Sulfurous Springs': painland(['B', 'R']),

  // --- battle lands (typed) -------------------------------------------------
  'Canopy Vista': battleland(['G', 'W']),
  'Cinder Glade': battleland(['R', 'G']),
  'Prairie Stream': battleland(['W', 'U']),
  'Smoldering Marsh': battleland(['B', 'R']),
  'Vernal Fen': battleland(['B', 'G']),

  // --- shock lands (typed) --------------------------------------------------
  'Blood Crypt': shockland(['B', 'R']),
  'Hallowed Fountain': shockland(['W', 'U']),
  'Overgrown Tomb': shockland(['B', 'G']),
  'Sacred Foundry': shockland(['R', 'W']),
  'Steam Vents': shockland(['U', 'R']),
  'Stomping Ground': shockland(['R', 'G']),

  // --- snarls ---------------------------------------------------------------
  'Furycalm Snarl': snarl(['Mountain', 'Plains'], ['R', 'W']),
  'Necroblossom Snarl': snarl(['Swamp', 'Forest'], ['B', 'G']),
  'Fortified Village': snarl(['Forest', 'Plains'], ['G', 'W']),
  'Foreboding Ruins': snarl(['Swamp', 'Mountain'], ['B', 'R']),
  'Game Trail': snarl(['Mountain', 'Forest'], ['R', 'G']),
  'Port Town': snarl(['Plains', 'Island'], ['W', 'U']),

  // --- slow lands, "two or more opponents" ---------------------------------
  'Deathcap Glade': slowland(['B', 'G']),
  'Haunted Ridge': slowland(['B', 'R']),
  'Luxury Suite': crowdland(['B', 'R']),
  'Undergrowth Stadium': crowdland(['B', 'G']),

  // --- typed cycling duals, tri-lands, bounce lands -------------------------
  'Canyon Slough': cyclingDual(['B', 'R']),
  'Festering Thicket': cyclingDual(['B', 'G']),
  'Sheltered Thicket': cyclingDual(['R', 'G']),
  'Jungle Shrine': triland(['R', 'G', 'W']),
  'Mystic Monastery': triland(['U', 'R', 'W']),
  'Golgari Rot Farm': bounceland(['B', 'G']),
  'Rakdos Carnarium': bounceland(['B', 'R']),

  // --- tainted, filter ------------------------------------------------------
  'Tainted Peak': taintedland(['B', 'R']),
  'Tainted Wood': taintedland(['B', 'G']),
  'Mossfire Valley': filterland(['R', 'G']),
  'Sungrass Prairie': filterland(['G', 'W']),
  'Sunscorched Divide': filterland(['R', 'W']),
  'Shadowblood Ridge': filterland(['B', 'R']),

  // --- whole cards ----------------------------------------------------------
  'Reliquary Tower': {
    oracleText: 'You have no maximum hand size.\n{T}: Add {C}.',
    script: script([{ kind: 'noMaxHandSize' }, COLORLESS]),
  },
  'Urborg, Tomb of Yawgmoth': {
    oracleText: 'Each land is a Swamp in addition to its other land types.',
    script: script([{ kind: 'static', applies: { types: ['Land'] }, subtypes: ['Swamp'] }]),
  },
  'Seraph Sanctuary': {
    oracleText: 'When this land enters, you gain 1 life.\nWhenever an Angel you control enters, you gain 1 life.\n{T}: Add {C}.',
    script: script([
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: gainLife(1) },
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: { subtypes: ['Angel'], controller: 'you' } }, effect: gainLife(1) },
      COLORLESS,
    ]),
  },
  'Spire of Industry': {
    oracleText: '{T}: Add {C}.\n{T}, Pay 1 life: Add one mana of any color. Activate only if you control an artifact.',
    script: script([
      COLORLESS,
      {
        kind: 'mana',
        cost: { tap: true },
        produces: [{ amount: 1, types: ['W', 'U', 'B', 'R', 'G'] }],
        requires: { kind: 'compare', left: { count: { controller: 'you', types: ['Artifact'] } }, op: '>=', right: 1 },
        sideEffect: { op: 'loseLife', player: 'controller', amount: 1 },
      },
    ]),
  },

  // --- partial: mana and entry automated, the rest stays with the table -----
  'Eumidian Hatchery': {
    oracleText:
      '{T}, Pay 1 life: Add {B}. Put a hatchling counter on this land.\nWhen this land is put into a graveyard from the battlefield, for each hatchling counter on it, create a 1/1 black Insect creature token with flying.',
    script: script(
      [
        {
          kind: 'mana',
          cost: { tap: true },
          produces: [{ amount: 1, types: ['B'] }],
          sideEffect: {
            op: 'sequence',
            effects: [
              { op: 'loseLife', player: 'controller', amount: 1 },
              { op: 'addCounters', what: 'self', counter: 'hatchling', count: 1 },
            ],
          },
        },
      ],
      ['Ao ir do campo para o cemitério: um Inseto 1/1 voador por marcador hatchling (manual).'],
    ),
  },
  'Minas Tirith': {
    oracleText:
      'Minas Tirith enters tapped unless you control a legendary creature.\n{T}: Add {W}.\n{1}{W}, {T}: Draw a card. Activate only if you attacked with two or more creatures this turn.',
    script: script(
      [
        {
          kind: 'entersTapped',
          unless: { kind: 'compare', left: { count: { controller: 'you', types: ['Creature'], supertypes: ['Legendary'] } }, op: '>=', right: 1 },
        },
        tapFor(['W']),
      ],
      ['{1}{W}, {T}: comprar um card se você atacou com duas ou mais criaturas neste turno (manual).'],
    ),
  },
  'Path of Ancestry': {
    oracleText:
      "This land enters tapped.\n{T}: Add one mana of any color in your commander's color identity. When that mana is spent to cast a creature spell that shares a creature type with your commander, scry 1. (Look at the top card of your library. You may put that card on the bottom.)",
    script: script(
      [ENTERS_TAPPED, { kind: 'mana', cost: { tap: true }, produces: [{ amount: 1, types: { kind: 'commanderIdentity' } }] }],
      ['Vidência 1 ao gastar essa mana numa criatura que compartilha tipo com o comandante (manual).'],
    ),
  },
  'Shifting Woodland': {
    oracleText:
      'This land enters tapped unless you control a Forest.\n{T}: Add {G}.\nDelirium — {2}{G}{G}: This land becomes a copy of target permanent card in your graveyard until end of turn. Activate only if there are four or more card types among cards in your graveyard.',
    script: script(
      [{ kind: 'entersTapped', unless: controlsAny(['Forest']) }, tapFor(['G'])],
      ['Delirium — {2}{G}{G}: vira cópia de um permanente do seu cemitério até o fim do turno (manual).'],
    ),
  },
  'Underground Mortuary': {
    oracleText:
      '({T}: Add {B} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)',
    script: script([ENTERS_TAPPED, { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, effect: { op: 'surveil', count: 1 } }]),
  },
  'Bojuka Bog': {
    oracleText: "This land enters tapped.\nWhen this land enters, exile target player's graveyard.\n{T}: Add {B}.",
    script: script([
      ENTERS_TAPPED,
      { kind: 'triggered', trigger: { on: 'entersBattlefield', which: 'self' }, targets: [{ kind: 'player', who: 'any' }], effect: { op: 'exile', what: { inZone: 'graveyard', of: { target: 0 } } } },
      tapFor(['B']),
    ]),
  },
  'Dakmor Salvage': {
    oracleText:
      'This land enters tapped.\n{T}: Add {B}.\nDredge 2 (If you would draw a card, you may mill two cards instead. If you do, return this card from your graveyard to your hand.)',
    script: script([ENTERS_TAPPED, tapFor(['B'])], ['Dragar 2: no lugar de comprar, moer 2 e voltar esta carta do cemitério para a mão (manual).']),
  },
  'Emeria, the Sky Ruin': {
    oracleText:
      'This land enters tapped.\nAt the beginning of your upkeep, if you control seven or more Plains, you may return target creature card from your graveyard to the battlefield.\n{T}: Add {W}.',
    script: script([
      ENTERS_TAPPED, tapFor(['W']),
      {
        kind: 'triggered', trigger: { on: 'beginningOfUpkeep', whose: 'you' },
        condition: { kind: 'compare', left: { count: { controller: 'you', subtypes: ['Plains'] } }, op: '>=', right: 7 },
        targets: [{ kind: 'object', selector: { zone: 'graveyard', controller: 'you', types: ['Creature'] } }],
        effect: { op: 'optional', prompt: 'Devolver a criatura ao campo?', then: { op: 'move', what: { target: 0 }, to: 'battlefield' } },
      },
    ]),
  },
  'Midgar, City of Mako': {
    oracleText: 'This land enters tapped.\n{T}: Add {B}.',
    script: script([ENTERS_TAPPED, tapFor(['B'])]),
  },
  'Spinerock Knoll': {
    oracleText:
      'Hideaway 4 (When this land enters, look at the top four cards of your library, exile one face down, then put the rest on the bottom in a random order.)\nThis land enters tapped.\n{T}: Add {R}.\n{R}, {T}: You may play the exiled card without paying its mana cost if an opponent was dealt 7 or more damage this turn.',
    script: script([ENTERS_TAPPED, tapFor(['R'])], ['Esconderijo 4 e jogar a carta exilada de graça (manual).']),
  },
  'Windbrisk Heights': {
    oracleText:
      'Hideaway 4 (When this land enters, look at the top four cards of your library, exile one face down, then put the rest on the bottom in a random order.)\nThis land enters tapped.\n{T}: Add {W}.\n{W}, {T}: You may play the exiled card without paying its mana cost if you attacked with three or more creatures this turn.',
    script: script([ENTERS_TAPPED, tapFor(['W'])], ['Esconderijo 4 e jogar a carta exilada de graça (manual).']),
  },
  'Myriad Landscape': {
    oracleText:
      'This land enters tapped.\n{T}: Add {C}.\n{2}, {T}, Sacrifice this land: Search your library for up to two basic land cards that share a land type, put them onto the battlefield tapped, then shuffle.',
    script: script([ENTERS_TAPPED, COLORLESS], ['{2}, {T}, sacrificar: buscar até dois terrenos básicos do mesmo tipo, virados (manual).']),
  },
  'Mountain Valley': {
    oracleText:
      'This land enters tapped.\n{T}, Sacrifice this land: Search your library for a Mountain or Forest card, put it onto the battlefield, then shuffle.',
    script: script([ENTERS_TAPPED, fetchFor(['Mountain', 'Forest'], {})]),
  },
  'Rocky Tar Pit': {
    oracleText:
      'This land enters tapped.\n{T}, Sacrifice this land: Search your library for a Swamp or Mountain card, put it onto the battlefield, then shuffle.',
    script: script([ENTERS_TAPPED, fetchFor(['Swamp', 'Mountain'], {})]),
  },

  // --- fetches: they search instead of tapping for mana (ADR-030) ----------
  'Evolving Wilds': wilds(),
  'Terramorphic Expanse': wilds(),
  'Fabled Passage': {
    oracleText:
      '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. Then if you control four or more lands, untap that land.',
    script: script([
      {
        kind: 'activated',
        cost: { tap: true, sacrificeSelf: true },
        effect: {
          op: 'sequence',
          effects: [
            { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true },
            {
              op: 'conditional',
              if: { kind: 'compare', left: { count: { controller: 'you', types: ['Land'] } }, op: '>=', right: 4 },
              then: { op: 'untap', what: 'chosen' },
            },
          ],
        },
      },
    ]),
  },
  'Bloodstained Mire': fetchland(['Swamp', 'Mountain']),
  'Verdant Catacombs': fetchland(['Swamp', 'Forest']),
  'Wooded Foothills': fetchland(['Mountain', 'Forest']),
  'Escape Tunnel': {
    oracleText:
      "{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.\n{T}, Sacrifice this land: Target creature with power 2 or less can't be blocked this turn.",
    script: script(
      [
        {
          kind: 'activated',
          cost: { tap: true, sacrificeSelf: true },
          effect: { op: 'searchLibrary', filter: { types: ['Land'], supertypes: ['Basic'] }, count: 1, to: 'battlefield', tapped: true },
        },
        {
          kind: 'activated',
          cost: { tap: true, sacrificeSelf: true },
          targets: [{ kind: 'object', selector: { types: ['Creature'], maxPower: 2 } }],
          effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, flags: ['unblockable'] },
        },
      ],
    ),
  },

  // --- {C} only: what else they make can't be expressed yet -----------------
  'Cavern of Souls': colorlessPlus(
    'As this land enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type, and that spell can\'t be countered.',
    ['A mana colorida restrita ao tipo escolhido não existe na engine: este terreno só gera {C}.'],
  ),
  'Secluded Courtyard': colorlessPlus(
    'As this land enters, choose a creature type.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a creature spell of the chosen type or activate an ability of a creature source of the chosen type.',
    ['A mana colorida restrita ao tipo escolhido não existe na engine: este terreno só gera {C}.'],
  ),
  'Nykthos, Shrine to Nyx': colorlessPlus(
    '{T}: Add {C}.\n{2}, {T}: Choose a color. Add an amount of mana of that color equal to your devotion to that color. (Your devotion to a color is the number of mana symbols of that color in the mana costs of permanents you control.)',
    ['A mana por devoção não existe na engine: este terreno só gera {C}.'],
  ),
  'Phyrexian Tower': colorlessPlus('{T}: Add {C}.\n{T}, Sacrifice a creature: Add {B}{B}.', [
    'Sacrificar uma criatura por {B}{B} não existe na engine: este terreno só gera {C}.',
  ]),
  'Cabal Stronghold': colorlessPlus('{T}: Add {C}.\n{3}, {T}: Add {B} for each basic Swamp you control.', [
    'A mana por Pântano básico não existe na engine: este terreno só gera {C}.',
  ]),
  'Fire-Lit Thicket': colorlessPlus('{T}: Add {C}.\n{R/G}, {T}: Add {R}{R}, {R}{G}, or {G}{G}.', [
    'O filtro de custo híbrido não existe na engine: este terreno só gera {C}.',
  ]),
  'Rugged Prairie': colorlessPlus('{T}: Add {C}.\n{R/W}, {T}: Add {R}{R}, {R}{W}, or {W}{W}.', [
    'O filtro de custo híbrido não existe na engine: este terreno só gera {C}.',
  ]),
  'Twilight Mire': colorlessPlus('{T}: Add {C}.\n{B/G}, {T}: Add {B}{B}, {B}{G}, or {G}{G}.', [
    'O filtro de custo híbrido não existe na engine: este terreno só gera {C}.',
  ]),
  "Bonders' Enclave": {
    oracleText: '{T}: Add {C}.\n{3}, {T}: Draw a card. Activate only if you control a creature with power 4 or greater.',
    script: script([COLORLESS, {
      kind: 'activated', cost: { mana: '{3}', tap: true },
      requires: { kind: 'compare', left: { count: { types: ['Creature'], controller: 'you', minPower: 4 } }, op: '>=', right: 1 },
      effect: { op: 'draw', player: 'controller', count: 1 },
    }]),
  },
  'Scavenger Grounds': {
    oracleText: '{T}: Add {C}.\n{2}, {T}, Sacrifice a Desert: Exile all graveyards.',
    script: script([COLORLESS, {
      kind: 'activated', cost: { mana: '{2}', tap: true, sacrifice: { what: { subtypes: ['Desert'] }, count: 1 } },
      effect: { op: 'exile', what: { inZone: 'graveyard', of: 'each' } },
    }]),
  },
  "Rogue's Passage": {
    oracleText: '{T}: Add {C}.\n{4}, {T}: Target creature can\'t be blocked this turn.',
    script: script([COLORLESS, {
      kind: 'activated', cost: { mana: '{4}', tap: true }, targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
      effect: { op: 'pump', what: { target: 0 }, power: 0, toughness: 0, flags: ['unblockable'] },
    }]),
  },
  "Slayers' Stronghold": {
    oracleText: '{T}: Add {C}.\n{R}{W}, {T}: Target creature gets +2/+0 and gains vigilance and haste until end of turn.',
    script: script([COLORLESS, {
      kind: 'activated', cost: { mana: '{R}{W}', tap: true }, targets: [{ kind: 'object', selector: { types: ['Creature'] } }],
      effect: { op: 'pump', what: { target: 0 }, power: 2, toughness: 0, keywords: ['vigilance', 'haste'] },
    }]),
  },
  'Throne of the High City': {
    oracleText: '{T}: Add {C}.\n{4}, {T}, Sacrifice this land: You become the monarch.',
    script: script([COLORLESS, {
      kind: 'activated', cost: { mana: '{4}', tap: true, sacrificeSelf: true },
      effect: { op: 'designate', designation: 'monarch', player: 'controller' },
    }]),
  },
  'War Room': colorlessPlus(
    "{T}: Add {C}.\n{3}, {T}, Pay life equal to the number of colors in your commanders' color identity: Draw a card.",
    ['{3}, {T}, pagar vida igual ao número de cores da identidade do comandante: comprar um card (manual).'],
  ),
};
