<p align="center"><img src="docs/images/mark.svg" width="82" alt=""></p>
<h1 align="center">Chip Studio</h1>
<p align="center"><strong>Build a processor, run a program and watch each instruction move through the chip.</strong></p>
<p align="center">
  <a href="https://github.com/Anatomik5/chip-studio/releases/download/v0.3.0-beta.1/chip-studio.html"><img alt="Download offline app" src="https://img.shields.io/badge/Download-offline_HTML-56d6a5?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/License-MIT-e8b765?style=for-the-badge"></a>
</p>
<p align="center"><a href="README.ru.md">По-русски</a> · <a href="#first-minute">First minute</a> · <a href="docs/GUIDE.md">Handbook</a> · <a href="examples">Examples</a> · <a href="CONTRIBUTING.md">Contribute</a></p>

![Chip Studio showing the simulated RISC-V processor in the 3D chip view](docs/images/chip.png)

**What happens between a line of C and a change on an output pin?** Chip Studio is an interactive computer architecture lab for students, teachers and hardware tinkerers. Start with two switches and a lamp, trace a program through a RISC-V core, or design an instruction of your own.

## First minute

1. **[Download chip-studio.html](https://github.com/Anatomik5/chip-studio/releases/download/v0.3.0-beta.1/chip-studio.html)** and double-click the saved file in a desktop browser. No installation, account, internet connection or AI model needed after download. Choose English at the top right if the app opens in Russian.
2. Flip both switches. The lamp lights up when both inputs are high. Choose **Run your first CPU**.
3. Press **One step** twice. The sum goes from **5** to **9** as the CPU adds 4. Predict the next value, then press again. Each step here runs until the next output. For individual clocks, open **Code and settings**.

## Pick an experiment

| Start with a gate | Design a datapath |
| --- | --- |
| [![Two switches and an AND gate](docs/images/logic.png)](docs/images/logic.png) | [![Processor datapath](docs/images/core.png)](docs/images/core.png) |
| Try all four inputs. Then [build an adder](docs/GUIDE.md#chapter-2--build-an-alu) and see why four bits cannot hold 16. | [Disconnect register feedback](docs/GUIDE.md#follow-a-value-through-your-processor) and find out why the same program now returns 12 instead of 14. |
| **Follow C into hardware** | **Explain a pipeline stall** |
| [![C source and RV32I execution](docs/images/c-to-hardware.png)](docs/images/c-to-hardware.png) | [![Five stages with a dependency](docs/images/pipeline.png)](docs/images/pipeline.png) |
| [Run a loop](docs/GUIDE.md#write-and-run-c-offline) with N = 5. Follow the generated instructions to see how 15 reaches OUT. | [Turn forwarding off](docs/GUIDE.md#compare-five-stage-pipelines). Count the extra cycles and check whether the answer changed. |

## Bring your own design

![Verilog editor and the circuit generated from the source](docs/images/code.png)

Open the [4-bit ALU](examples/simple_alu.v), [accumulator CPU](examples/mini_cpu.v) or [RISC-V examples](examples/riscv). Edit Verilog, inspect the generated schematic, compare two cycles in the waveform viewer and export a VCD trace. The [handbook](docs/GUIDE.md) covers custom instruction sets, ELF import, debugging and FPGA experiments.

**Scope** · This beta implements a [Verilog subset](docs/VERILOG_SUPPORT.md) and a [small integer C compiler](docs/GUIDE.md#write-and-run-c-offline). The 3D view illustrates the design. [Timing and area estimates](docs/ESTIMATES.md) are educational approximations. Desktop integration adds external verification and FPGA tools.

**Privacy** · The offline exercises run locally. The optional desktop tutor can use Ollama. Choosing an external AI provider sends requests and relevant code to that service.

## Develop locally

Use Node.js 22.12+ with npm and Git.

```sh
git clone https://github.com/Anatomik5/chip-studio.git
cd chip-studio
npm install
npm run dev
```

| Command | Result |
| --- | --- |
| `npm run dev:web` | Start the browser UI with Vite |
| `npm test` | Run the automated tests |
| `npm run test:app` | Build and exercise the Electron app |
| `npm run build:standalone` | Create `release/chip-studio.html` with third-party notices |
| `npm run test:offline` | Test that file in Edge on Windows or Chrome elsewhere |

## Community and license

[Report a bug or suggest a lesson](https://github.com/Anatomik5/chip-studio/issues/new/choose) · [Contribution guide](CONTRIBUTING.md) · [45-minute classroom plan in Russian](docs/PILOT.md)

Chip Studio is [MIT licensed](LICENSE). Dependencies retain their own licenses. See the [desktop redistribution notes](docs/GUIDE.md#check-a-design-with-two-independent-tools) before packaging installers.
