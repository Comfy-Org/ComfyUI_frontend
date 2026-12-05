import type { AgentAskOption } from '@comfyorg/ingest-types'

/** What the fake agent does with a question about some nodes. */
export type FakeOutcome =
  | { kind: 'answer'; text: string }
  | { kind: 'ask'; text: string; prompt: string; options: AgentAskOption[] }
  | { kind: 'fail'; text: string; error: string }

const ASKS = /upscal|add|swap|replace|change|fix/i
const FAILS = /fail|broken|crash/i

function first(titles: readonly string[]): string {
  return titles[0] ?? 'these nodes'
}

/**
 * The fake agent's scripted reply: it asks before changing the graph, fails
 * on a question about failures, and otherwise answers.
 */
export function fakeOutcome(
  question: string,
  nodeTitles: readonly string[]
): FakeOutcome {
  const where = first(nodeTitles)
  if (FAILS.test(question))
    return {
      kind: 'fail',
      text: `Checking ${where}…`,
      error: `I couldn't read the settings on ${where}. Try again in a moment.`
    }
  if (ASKS.test(question))
    return {
      kind: 'ask',
      text: `I can do that on ${where}.`,
      prompt: 'Which upscaler should I add after it?',
      options: [
        { id: 'ultrasharp', label: '4x-UltraSharp', description: 'Sharper' },
        { id: 'realesrgan', label: 'RealESRGAN 2×', description: 'Faster' }
      ]
    }
  if (nodeTitles.some((title) => /prompt|clip text/i.test(title)))
    return {
      kind: 'answer',
      text: `The positive prompt is 62 words and leads with style, so the subject gets less weight. Moving “fennec girl, campfire” to the front usually fixes that. Want me to reorder it?`
    }
  return {
    kind: 'answer',
    text: `${where} runs 20 steps at CFG 8. For crisper detail, try 30 steps and CFG 6.5; the extra steps add about a second per image. Say the word and I'll change it.`
  }
}

/** What the fake agent says once you answer its question. */
export function fakeFollowThrough(
  choice: string,
  nodeTitles: readonly string[]
) {
  return `Added ${choice} after ${first(nodeTitles)} and wired it to the output.`
}

/** The text of a reply cut into the chunks it streams in. */
export function streamChunks(text: string, words = 3): string[] {
  const tokens = text.split(/(?<=\s)/)
  const chunks: string[] = []
  for (let i = 0; i < tokens.length; i += words)
    chunks.push(tokens.slice(i, i + words).join(''))
  return chunks
}
