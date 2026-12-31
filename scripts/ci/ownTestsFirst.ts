/**
 * Q-280 — the order of the test files in the mutation run (vitest.stryker.config.ts).
 *
 * A mutant is tried until the first test fails. Vitest starts with the files that failed last, then the longest,
 * so a mutant that its own unit test catches in a moment can first sit through whole backtests. Every file still runs for a mutant
 * that survives: the order changes the time, never the score.
 */
import { statSync } from 'node:fs'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

export default class OwnTestsFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    // Stryker names the mutated file here: …/lib/quant/indicators.ts
    const [, folder, name] = this.ctx.config.related?.[0]?.match(/\/lib\/(\w+)\/(?:.*\/)?(\w+)\.ts$/) ?? []
    const distance = (file: string) => (file.includes(`/__tests__/${folder}/${name}.test.`) ? 0 : file.includes(`/__tests__/${folder}/`) ? 1 : 2)
    const key = new Map(files.map((spec) => [spec, [distance(spec.moduleId), statSync(spec.moduleId).size]]))
    return [...files].sort((a, b) => key.get(a)![0] - key.get(b)![0] || key.get(a)![1] - key.get(b)![1])
  }
}
