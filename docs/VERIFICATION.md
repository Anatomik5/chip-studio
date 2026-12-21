# Verification and accuracy

## What we compare

- [RV32I](../tests/riscv.test.ts) compares randomized programs on the compiled design with a separately written instruction model, including register state, memory and PC. Inspect the [decoder](../examples/riscv/decoder.v) and [assembler](../src/engine/rv32.ts).
- Integer operations include ADD/SUB, shifts, comparisons, logic and immediate forms. Control includes branches, JAL and JALR. Loads/stores cover byte, halfword and word accesses. LUI and AUIPC form upper immediates. Do not assume privileged mode, OS services or full ISA compliance.
- [Five stages](../tests/fiveStage.test.ts), [cache](../tests/cache.test.ts), [prediction](../tests/branchPrediction.test.ts) and [writeback](../tests/writeback.test.ts) include independent Icarus checks on selected designs.
- [Offline check](../tests/app/offline.mjs) exercises the gate, CPU, C and course-file transfer with networking disabled, including blocked browser storage.

## Reproduce

Use Node.js 22.12+, npm and Edge on Windows or Chrome elsewhere. Run `npm ci`, then `npm run check`. Use `npm run test:app` separately on a graphical desktop. The initial local suite passed 322 tests in 34 files. Counts change as cases are added.

These checks cover specific inputs. They do not prove all HDL, instruction or hardware behavior. [Known limits](LIMITATIONS.md).
