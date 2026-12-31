import type { Rule } from './astTypes'

const VERB_SUFFIXES = [
  'e',
  'ed',
  'es',
  'ing',
  'er',
  'ers',
  'able',
  'ation',
  'ations',
  'ational',
]

const VERB_STEMS = [
  'analys',
  'apologis',
  'authoris',
  'capitalis',
  'categoris',
  'centralis',
  'characteris',
  'criticis',
  'customis',
  'deserialis',
  'digitis',
  'emphasis',
  'finalis',
  'generalis',
  'initialis',
  'internationalis',
  'localis',
  'materialis',
  'maximis',
  'memoris',
  'minimis',
  'modernis',
  'normalis',
  'optimis',
  'organis',
  'paralys',
  'parameteris',
  'personalis',
  'prioritis',
  'quantis',
  'randomis',
  'rasteris',
  'realis',
  'recognis',
  'serialis',
  'specialis',
  'stabilis',
  'standardis',
  'summaris',
  'synchronis',
  'tokenis',
  'utilis',
  'vectoris',
  'virtualis',
  'visualis',
]

const OUR_SUFFIXES = [
  '',
  's',
  'ed',
  'ing',
  'al',
  'ally',
  'ful',
  'less',
  'able',
  'ably',
  'ite',
  'ites',
  'hood',
  'hoods',
]

const OUR_STEMS = [
  'armour',
  'behaviour',
  'colour',
  'endeavour',
  'favour',
  'flavour',
  'harbour',
  'honour',
  'humour',
  'labour',
  'neighbour',
  'odour',
  'rumour',
  'vapour',
]

const WHOLE_WORDS: Record<string, string> = {
  artefact: 'artifact',
  artefacts: 'artifacts',
  cancelled: 'canceled',
  cancelling: 'canceling',
  catalogue: 'catalog',
  catalogues: 'catalogs',
  centre: 'center',
  centred: 'centered',
  centres: 'centers',
  centring: 'centering',
  channelled: 'channeled',
  defence: 'defense',
  fibre: 'fiber',
  fulfil: 'fulfill',
  fulfilment: 'fulfillment',
  fulfils: 'fulfills',
  fuelled: 'fueled',
  grey: 'gray',
  greyed: 'grayed',
  greys: 'grays',
  greyscale: 'grayscale',
  labelled: 'labeled',
  labelling: 'labeling',
  levelled: 'leveled',
  licence: 'license',
  licences: 'licenses',
  litre: 'liter',
  metre: 'meter',
  metres: 'meters',
  modelled: 'modeled',
  modeller: 'modeler',
  modelling: 'modeling',
  offence: 'offense',
  programme: 'program',
  programmes: 'programs',
  signalled: 'signaled',
  signalling: 'signaling',
  totalled: 'totaled',
  travelled: 'traveled',
  traveller: 'traveler',
  travelling: 'traveling',
  tunnelled: 'tunneled',
}

function withSuffixes(
  stems: readonly string[],
  suffixes: readonly string[],
  american: (stem: string) => string,
): [string, string][] {
  return stems.flatMap((stem) =>
    suffixes.map((suffix): [string, string] => [
      stem + suffix,
      american(stem) + suffix,
    ]),
  )
}

const AMERICAN_PLURALS = new Set(['analyses', 'paralyses'])

const AMERICAN_SPELLING = new Map<string, string>(
  [
    ...withSuffixes(VERB_STEMS, VERB_SUFFIXES, (stem) =>
      stem.replace(/s$/, 'z'),
    ),
    ...withSuffixes(OUR_STEMS, OUR_SUFFIXES, (stem) =>
      stem.replace(/our$/, 'or'),
    ),
    ...Object.entries(WHOLE_WORDS),
  ].filter(([british]) => !AMERICAN_PLURALS.has(british)),
)

const WORD = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g

function britishWords(text: string): { british: string; american: string }[] {
  return Array.from(text.matchAll(WORD), ([word]) => word.toLowerCase())
    .map((british) => ({ british, american: AMERICAN_SPELLING.get(british) }))
    .filter(
      (entry): entry is { british: string; american: string } =>
        entry.american !== undefined,
    )
}

export const noBritishSpelling: Rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Spell comments and the names a file declares in American English',
    },
    schema: [],
    messages: {
      british: "Use the American spelling '{{american}}', not '{{british}}'.",
    },
  },
  create(context) {
    function check(
      node: NonNullable<Parameters<typeof context.report>[0]['node']>,
      text: string,
    ) {
      for (const data of britishWords(text))
        context.report({ node, messageId: 'british', data })
    }

    return {
      'Program:exit'() {
        for (const comment of context.sourceCode.getAllComments())
          check(comment, comment.value.replace(/`[^`]*`/g, ' '))
        const declaredNames = new Set(
          context.sourceCode.scopeManager.scopes.flatMap((scope) =>
            scope.variables.flatMap((variable) =>
              variable.defs
                .filter(
                  (def) =>
                    !(
                      def.type === 'ImportBinding' &&
                      def.node.type === 'ImportSpecifier' &&
                      (def.node.imported.type === 'Identifier'
                        ? def.node.imported.name
                        : def.node.imported.value) === def.node.local.name
                    ),
                )
                .map((def) => def.name),
            ),
          ),
        )
        for (const name of declaredNames) check(name, name.name)
      },
    }
  },
}
