/**
 * A before/after pair the agent backend declares for one output image of a
 * transform run (upscale, img2img, recognised edit). Shape of one entry of
 * `compare_pairs` on `wait_for_job` / `get_output` tool calls.
 *
 * TODO(compare-pairs wiring): replace with the generated ingest type once the
 * cloud contract lands and `push-ingest-types-to-frontend` regenerates it.
 * This is the only place the shape is declared.
 */
type CompareFileType = 'input' | 'output' | 'temp'

export interface CompareFileRef {
  filename: string
  subfolder: string
  type: CompareFileType
}

export interface ComparePair {
  v: 1
  kind: string
  before: CompareFileRef
  after: CompareFileRef & { node_id: string }
  /**
   * `exact`: after is a rescale of the whole input. `cover`: after is a centre
   * crop of the input, so Before is drawn with centred `object-fit: cover`.
   */
  align: 'exact' | 'cover'
  job_id: string
  /** RFC 3339 time the job started; bounds the Local freshness check. */
  job_started_at: string
}
