import { it } from 'vitest'

// Q-286: nine tests looped over trades that did not exist and checked nothing. `requireAssertions` in
// vitest.config.ts fails such a test. This one is hollow on purpose, and `fails` expects it to fail.
it.fails('a test that checks nothing does not pass', () => {})
