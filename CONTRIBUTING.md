# Contributing to Chip Studio

Pick a small change that someone can reproduce. For a simulation bug, please include a minimal program, input, cycle number, expected result and actual result. Remove personal data and API keys before attaching a project.

1. Fork the repository and create a branch from `main`.
2. Use Node.js 22.12+ and run `npm ci`. Start Electron with `npm run dev` or the browser UI with `npm run dev:web`.
3. Add a regression test. Keep simulation in `src/engine`, views in `src/ui` and shared contracts in `src/types`. The tutor proposes source changes. Compile Verilog to update the circuit and validate port direction and width before wiring.
4. Run `npm test` and `npm run build`. For UI changes, run `npm run test:app` and check English and Russian labels. For browser changes, run `npm run build:standalone` followed by `npm run test:offline` with Edge on Windows or Chrome elsewhere.
5. Open a pull request with reproduction steps and a screenshot if the UI changed. Leave generated builds out of commits.

The [handbook](docs/GUIDE.md) covers the teaching workflows. The [architecture notes](docs/ARCHITECTURE.md) are in Russian.
