/**
 * Vitest setup — register @testing-library/jest-dom matchers globally so
 * component tests can use `toBeInTheDocument`, `toHaveAttribute`,
 * `toHaveTextContent`, etc.
 *
 * Phase 16 (2026-05-24) — Q-027 component-test infrastructure.
 */
import '@testing-library/jest-dom/vitest'

// Q-230: a test that forgot to replace a request fails here, instead of asking the real service.
globalThis.fetch = (input) => Promise.reject(new Error(`Tests have no network: stub fetch or mock the module (${String(input)})`))
