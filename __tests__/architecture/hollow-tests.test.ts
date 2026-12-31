import { it } from 'vitest'

// Q-286: ten tests checked nothing; most looped over trades that did not exist. `requireAssertions` in
// vitest.config.ts fails such a test. This one is hollow on purpose, and `fails` expects it to fail.
it.fails('a test that checks nothing does not pass', () => {})
