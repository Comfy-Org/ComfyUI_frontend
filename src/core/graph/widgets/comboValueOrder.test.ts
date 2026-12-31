import { describe, expect, it } from 'vitest'

import { sortFilenamesCaseInsensitive } from './comboValueOrder'

describe('sortFilenamesCaseInsensitive', () => {
  it.for([
    {
      list: 'a server-sorted file list',
      values: ['Beta.pt', 'Zeta.pt', 'alpha.pt', 'delta.pt'],
      expected: ['alpha.pt', 'Beta.pt', 'delta.pt', 'Zeta.pt'],
    },
    {
      list: 'a server-sorted file list after a leading None',
      values: ['None', 'Beta.pt', 'alpha.pt'],
      expected: ['None', 'alpha.pt', 'Beta.pt'],
    },
    {
      list: 'a hand-ordered file list',
      values: ['sam2_large.pt', 'sam2.1_tiny.pt', 'Sam2_base.pt'],
      expected: ['sam2_large.pt', 'sam2.1_tiny.pt', 'Sam2_base.pt'],
    },
    {
      list: 'a server-sorted file list before trailing entries',
      values: ['Beta.pt', 'alpha.pt', 'pixel_space'],
      expected: ['alpha.pt', 'Beta.pt', 'pixel_space'],
    },
    {
      list: 'a file list with a non-file entry between files',
      values: ['Beta.pt', 'aardvark', 'alpha.pt'],
      expected: ['Beta.pt', 'aardvark', 'alpha.pt'],
    },
    {
      list: 'a list without filenames',
      values: ['euler', 'dpm_2', 'Heun'],
      expected: ['euler', 'dpm_2', 'Heun'],
    },
  ])('orders $list as $expected', ({ values, expected }) => {
    expect(sortFilenamesCaseInsensitive(values)).toEqual(expected)
  })
})
