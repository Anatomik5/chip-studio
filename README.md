<p align="center"><img src="docs/images/mark.svg" width="64" alt=""></p>
<h1 align="center">Chip Studio</h1>
<p align="center"><strong>Build a CPU. Watch it run.</strong></p>
<p align="center">A visual CPU simulator and RISC-V simulator for learning computer architecture.<br>Design your own processor, trace C and assembly, and inspect live Verilog circuits.</p>
<p align="center"><a href="https://anatomik5.github.io/chip-studio/app/?lang=en"><img alt="Launch simulator in browser" src="https://img.shields.io/badge/Launch_in_browser-74e8bc?style=for-the-badge"></a> <a href="https://github.com/Anatomik5/chip-studio/releases/download/v0.3.0-beta.1/chip-studio.html"><img alt="Download offline HTML" src="https://img.shields.io/badge/Download_offline-283a47?style=for-the-badge"></a></p>
<p align="center"><a href="README.ru.md">По-русски</a> · <a href="https://anatomik5.github.io/chip-studio/de/">Deutsch</a> · <a href="docs/GETTING_STARTED.md">First steps</a> · <a href="docs/GUIDE.md">Handbook</a> · <a href="docs/TEACHERS.md">For teachers</a> · <a href="LICENSE">MIT</a></p>

[![18-second walkthrough from a logic gate to C, RV32I and a 3D chip](docs/images/tour.gif)](https://anatomik5.github.io/chip-studio/app/?lang=en)

## Your first minute

[Open the lab](https://anatomik5.github.io/chip-studio/app/?lang=en) on a desktop browser. Flip both switches and watch the lamp turn on. Choose **Run your first CPU**, then press **One step** twice. The output goes from 5 to 9. **Can you predict the next value?**

<details><summary>Check your prediction</summary>

It is **12**. The CPU adds 5, then 4, then 3. Each step here runs to the next output. Choose **Code and settings** for individual clocks.

</details>

For a classroom without internet, [download chip-studio.html](https://github.com/Anatomik5/chip-studio/releases/download/v0.3.0-beta.1/chip-studio.html) and double-click the saved file. No account, installation or model required. The interface supports English and Russian.

## Pick an experiment

| Question | Try it |
| --- | --- |
| Why does 15 + 4 become 3? | [Build a four-bit CPU](https://anatomik5.github.io/chip-studio/learn/build-a-cpu/) |
| Where does a C variable go? | [Follow ADD into a register](https://anatomik5.github.io/chip-studio/learn/c-to-assembly/) |
| Why is the pipeline waiting? | [Compare forwarding on and off](https://anatomik5.github.io/chip-studio/learn/cpu-pipeline/) |
| Can a bigger cache prevent a miss? | [Change the number of cache lines](https://anatomik5.github.io/chip-studio/learn/cache-memory/) |

[All ten experiments](https://anatomik5.github.io/chip-studio/) · [Course](docs/COURSE.md) · [Example files](examples/README.md) · [FAQ](docs/FAQ.md)

## Design and test a processor

![The Verilog editor and the schematic compiled from it](docs/images/code.png)

Edit an ALU, build an instruction set, run a program and compare two clock cycles in the waveform viewer. Export a VCD trace for inspection. The desktop workspace adds external HDL tools and an optional tutor. Choosing a remote provider sends prompts and relevant code to that service.

**Beta** · The simulator supports a Verilog subset and a small integer C compiler. Chip layout and estimates are illustrative. Read [verification evidence](docs/VERIFICATION.md) and [limitations](docs/LIMITATIONS.md).

## Develop locally

Use Git, Node.js 22.12+ and npm.

```sh
git clone https://github.com/Anatomik5/chip-studio.git
cd chip-studio
npm install
npm run dev
```

Use `npm run dev:web` for the browser UI, `npm run check` for local release checks, and `npm run test:app` for Electron. [Build and deployment](docs/PUBLISHING.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Discussions](https://github.com/Anatomik5/chip-studio/discussions) · [Report a bug](https://github.com/Anatomik5/chip-studio/issues/new/choose) · [Citation](CITATION.cff)

Chip Studio is [MIT licensed](LICENSE). Dependencies retain their own licenses. Review [desktop redistribution notes](docs/GUIDE.md#check-a-design-with-two-independent-tools) before packaging installers.

## Contributors

Thank you to [Ankit Porwal (@AnkitPorwal04)](https://github.com/AnkitPorwal04), our first external contributor, for the [step-by-step Fibonacci trace](docs/GUIDE.md#follow-three-fibonacci-register-writes) and the regression test that checks it against the simulator in [PR #5](https://github.com/Anatomik5/chip-studio/pull/5).

[All contributors](https://github.com/Anatomik5/chip-studio/graphs/contributors) · [How to contribute](CONTRIBUTING.md)
