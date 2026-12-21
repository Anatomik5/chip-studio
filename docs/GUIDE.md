# Chip Studio handbook

## Write and run C offline

Open **Design → Configure RISC-V → Code and settings → Write C**. Set N to 5 and choose **Run C**. The starter loop returns 15. Switch to **RV32I** to see its generated assembly. For a shorter example, try

```c
unsigned twice_plus_one(unsigned n) {
    return (n << 1) + 1;
}
```

Choose **Build for stepping**, then **Cycle** to follow instructions on the Verilog core. The wrapper reads N from RAM address 0, calls the function with a0, writes the returned word to OUT and stops. OUT displays an unsigned 32-bit word. **Back** restores the previous assembly configuration. Your C draft stays in this browser when local storage is available.

The built-in educational compiler supports one function with zero or one parameter, one integer type throughout (`int` or `unsigned`), initialized locals, braced if/else, while and for, comparisons, addition, subtraction, bitwise operations and shifts. Finish with a return statement. Limits include 12 live variables, 256 machine words, 8192 source characters and 100,000 simulated cycles. No headers, pointers, arrays, function calls, multiplication or division. Use an external toolchain and ELF import for more complex programs that fit the core.

### Follow a C statement through the processor

With the starter sum and N = 5, select **Build for stepping → Path**. Use **Line →** to reach line 4, then **Cycle →** to see ADD read two registers and prepare the sum for writeback. The diagram shows the current instruction before its clock edge. A single C line can cover multiple instructions. **Wrapper** marks input, call, output and halt instructions supplied by the compiler. To see the RAM wait indicator, set 50 MHz and 60 ns before building. The register write appears only when the load is ready.

## Run compiled C on the RV32I core

Open **Design → Configure RISC-V → Code and settings → sum.elf**. The bundled [sum.c](../examples/riscv/sum.c) is already compiled. Set N to 5 and click **Run** for OUT = 15. Change N to 10 for 55. Each line in program.s contains the exact machine word with its byte address and decoded instruction in a comment. Step through the call and watch the stack pointer (x2) and return value (x10). **Undo import** restores the previous configuration while the lab is open.

To try your own code, retain the startup assembly and [linker script](../examples/riscv/rv32.ld). From the repository root with Zig 0.13.0 installed, run

```sh
zig cc -target riscv32-freestanding -mcpu=generic_rv32 -mabi=ilp32 -Os -ffreestanding -nostdlib -T examples/riscv/rv32.ld examples/riscv/sum.c -o examples/riscv/sum.elf
```

Choose **Import ELF** to open the result locally. The lab accepts little-endian RV32I ELF32 executables up to 1 MiB with entry address 0 and a single read/execute load segment of up to 256 instructions. Use the ILP32 ABI, no compressed instructions, runtime libraries or separate data segments. The example uses RAM address 0 for N, a stack starting at 256, a word store to 0x400 for output and ECALL to stop. The importer can grow ROM to fit and raises RAM to at least 256 bytes. Breakpoints refer to machine instructions. Compilation happens outside the app.

## One project, three starting points

- **Learn** takes you from four core chapters into nine architecture exercises and then the core designer. Continue resumes an unfinished chapter or practice variant. You can jump to any stage. Completion is recorded locally when a chapter’s final exercise passes.
- **Design** opens the core designer, block kit and RISC-V tools. The current project stays available above them.
- **Simulate** resumes the active circuit or starts the Tiny8 demo. After chapter 4, choose **Simulate circuit** to bring your solution, tests and selected N into the main simulator.

Moving between Home, Code and Simulate keeps the current clock position until you change the circuit, load another project or reload the app. **Recent projects** retains up to five previous local snapshots including tests, pin constraints and clock target. It does not retain simulation history. Save important work as a .chip file. Opening a different project clears the tutor conversation. The four chapters share a local course project. Workshop and IDE projects have their own save history.

## Follow a value through your processor

Open the custom architecture designer and choose **Datapath**. In the default example, select **MIX** in the ALU panel. Green arrows show active transfers. The register bank shows values before the clock edge. Step forward to see the write take effect, then follow the word through RAM and OUT.

Try disconnecting **Feedback from rd**. The old value of r3 (2) drops out of the computation and the final output changes from 14 to 12. Each edit regenerates Verilog and simulates the program again. **Apply** keeps the new instruction behavior. Escape discards the preview. This diagram groups logical transfers, including fetch and control, rather than physical chip wiring.

### Compare five-stage pipelines

Open **5 stages** in the architecture designer. The lab runs the current machine code twice in generated Verilog. Each row tracks one cycle of fetch (IF), decode (ID), execution (EX), memory (MEM) and writeback (WB). The separate **Pipeline** setting in the main editor still selects the original two-stage core.

Try **Stall** on the default example. OUT needs the value just loaded by LD, so even with forwarding it waits one cycle for memory. **Bypass** shows the register and value forwarded directly into EX. Switch forwarding off to see six wait cycles on the same program. Both versions produce 14. Taken branches discard younger instructions in IF and ID. Multi-cycle instructions hold EX while older instructions finish.

**Open Verilog in IDE** exports the selected core. This in-order model uses separate instruction and data memories, resolves branches in EX and stops after 1,500 cycles if the program does not finish. Cycle counts include filling and draining the pipeline.

### Write a first program in Mini C

In the architecture designer, open **Program → Mini C**. The starter sums 1 through 8. Click an assembly row to visit its execution, then click again to follow the next loop iteration. **Step** advances one clock. Variables show the register contents before that edge. **Apply and inspect datapath** opens the same cycle on the hardware diagram.

Try changing 8 to 5 and choose **Compile**. Final OUT should become 15. **Discard** leaves the project untouched. **Apply** replaces project assembly and saves the Mini C source alongside it in the architecture. Manual assembly edits are independent. Recompiling and applying Mini C regenerates the assembly.

Choose **Stack example** on Core-1. The loop sums the three words in `data` (2 + 4 + 6). Click **Next call** twice to see `plusOne(12)` call `twice(12)`. Step through the return or choose **End**. The first array element and OUT should both read 25, and the stack pointer should be back at 64. **My code** restores your draft.

Mini C is an educational subset. Declare initialized variables with `int` outside blocks, use assignments, `if` / `else`, `while`, `==`, `!=`, braces, line comments and `out(expression);`. Values are unsigned words of the core width. Decimal literals range from −2048 to 2047. Arithmetic, bitwise operations and shifts require corresponding plain register ALU instructions. The compiler selects instructions by behavior, so renamed opcodes work. Combined, rewired and microcoded ALU instructions cannot substitute for plain arithmetic. Variables and temporaries share the available registers, ROM holds 64 instructions including automatic HALT, and the preview traces up to 256 clocks.

Arrays such as `int a[3] = {1, 2, 3};` grow upward from RAM word 0. Uninitialized words start at zero on a fresh simulation. Define functions before the main statements, with one return expression using parameters, constants and previously defined functions. Calls reserve the last register as a stack pointer. Arguments, saved registers and a return selector share the same 64 RAM words as arrays, growing downward. The compiler rejects recursion and stack overlap. It checks constant indices at compile time and dynamic indices only along the preview trace. Exported hardware has no bounds trap.

Select **Predict the result** to practice on your own compiled program. Enter the unsigned decimal value you expect after the highlighted instruction, or ask for a hint. The check uses the next simulated state. You can get up to three questions about arithmetic, array writes and output, depending on which instructions ran.

### Debug Mini C

Compile the program and click a line number to set a breakpoint. **Debug** also offers a list of lines reached in the trace. In the starter program, set a breakpoint on line 4 and click **To stop** twice. Compare the sum before each addition. Use the line arrows to move between source lines, including function calls, or the cycle arrows to inspect individual instructions.

In **Stack example**, open **Debug**, select **RAM[0]** and use the forward arrow beside **Changes** twice. The first write changes 0 to 2, the second changes 2 to 25. Select a register to follow it instead. Changes are shown after the clock edge. A write of the same value does not count. Navigation replays up to 256 simulated clocks. Editing or swapping the source clears breakpoints.

### Compare processor performance

Open **Performance** in the architecture designer. Choose your program, the loop or the cache conflict example. Select a baseline, then click another row to see which costs changed. The loop compares forwarding with and without branch prediction. The cache example compares FIFO and LRU. Neither example overwrites your program.

The first three rows run the simple cores. The next three use five stages, adding forwarding and then prediction. The last four retain both features and add direct-mapped or two-way caches. L1 takes one cycle and L2 takes three. Adjust capacity and RAM latency to rerun the comparison.

CPI divides total cycles by retired instructions. IPC is the inverse. HALT is excluded. Register waits, memory waits, branch recovery and extra microsteps are separate costs. Other includes fetch, fill and drain. A check mark requires the same retired count, registers, RAM and OUT as the single-cycle core, plus the expected OUT if specified. Only verified rows are compared. The simple cores stop tracing after 256 cycles and the five-stage models after 1,500. Cycle counts alone cannot determine elapsed time across different clock frequencies.

### Predict loop branches

Open **5 stages → Branch prediction → Example · 8 iterations**. The example sums 1 through 8. Both cores produce 36. The baseline always fetches the next instruction. The two-bit predictor learns to follow the loop back to its start. Select **Next miss** to compare the first iteration with the exit. A wrong prediction discards IF and ID when EX resolves the branch.

The predictor has 16 counters indexed by the low four bits of the instruction address. Each starts at 01. States 00 and 01 predict fall-through, 10 and 11 predict taken. The counter saturates at either end. Branches 16 words apart share a counter. Savings compare actual cycle counts with the same forwarding and memory settings. Export the selected core with **Open Verilog in IDE**.

### Explore memory latency

Open **5 stages → L1 / L2 cache** to simulate the current program with a blocking, direct-mapped data cache. **Try an L2 example** temporarily switches to a separate program without modifying your design. Click the L1, L2 or RAM counters to find reads served by each level. The MEM column shows elapsed and total cycles for that access. Older writeback completes once while younger stages wait.

With four L1 lines, addresses 0 and 4 map to the same line. A store to 0 fills both levels. Reading 4 displaces 0 from L1. Reading 0 again hits L2, then L1. Increase L1 to eight lines to prevent this conflict. L2 has four times the line count of L1. Each line stores one word. Times are total cycles per access, including lookup. Every store takes RAM latency and updates both levels. Caches start empty on every run. Only data accesses are cached.

The settings apply to this experiment and its exported Verilog. **My program** restores the original design with default cache settings. **Restore one-cycle memory** turns off the experiment.

### Compare replacement policies

Choose **5 stages → L1 / L2 cache → Try LRU / FIFO**. This example uses two ways per set at both levels. Addresses 0, 2 and 4 share one L1 set with only two slots. The program accesses 0, 2, 0, 4, 0. When 4 arrives, LRU keeps the recently read 0 and replaces 2. FIFO replaces 0 because it arrived first. The final read of 0 then needs L2. Random uses a repeatable 8-bit pseudo-random sequence seeded with 165 on reset.

Select a policy to view its trace or export its Verilog. **Next eviction** jumps to a replacement. Highlighted slots show the address before and after the access. The three counters show reads served by L1, L2 and RAM. Switch **Ways** to 2 on your own program for the same comparison. Line count is total capacity, so two ways halve the number of sets. L2 updates on stores and L1 misses. Each configuration starts cold.

### Program the execution steps

Open **Datapath → Microprogram** on the default MIX instruction. The first cycle computes 3 × 4 and saves 12 in T. The next cycle adds the previous destination value (2) and writes 14. Change the second operator to subtraction to get 10. Click µ1 or µ2 to inspect that step, or advance through the trace with **Step**.

Each ALU formula can use two to four sequential operations. Custom combinational wiring is a separate mode, so restore the original formula before switching. T is available after the first step. Only the last step can update the register file or RAM. The PC and instruction stay in place until then. Four programmable pins S3…S0 drive the Verilog output `micro_signals` independently of writeback. Apply and save the architecture to keep your microprogram.

### Choose what gets written

Open **Datapath → Configure writeback** on MIX. The multiplexer (MUX) selects one value from the ALU, input A, input B or RAM. Select **A** and keep **r3** as the destination. The ALU still computes 14, but the next edge writes 3. Choose **When ALU result is zero** to skip this write and keep the original 2. Try **RAM** as the destination and step to see the register stay unchanged.

The condition always tests the ALU result. For ALU commands the memory address uses the low six bits of ra. LD and ST still add the offset. RAM starts with 64 zero words loaded from data.hex. A rule applies to every use of its opcode. **Reset routing** restores unconditional ALU → rd.

### Wire a custom ALU

Open **Datapath → Wire ALU blocks** on MIX. Click **+ Block**, select the **Y1** output and click the bottom input of **Y3**. The first multiplier now feeds two adders. The intermediate values are 12, 14 and 26. Click **Apply** to keep this instruction or go back to discard the preview.

Each instruction supports one to four combinational blocks within a single execution step. A is ra, B is rb or the immediate, D is the previous value of rd and Z is zero. Each block can use either input of your choice from these sources and earlier outputs. The final output writes rd. Unused outputs are marked ×. **Restore formula** removes custom wiring for the instruction. Save the architecture as an .isa.json file to share the wiring and program.

### Give the ALU a number instead of a register

On the default MIX cycle, leave feedback set to `+ rd`. Enter **5** for input B and choose **Create variant**. The designer adds an instruction with its own opcode and replaces only the selected source line with `MIXI r3, r1, 5`. OUT changes from 14 to 17 because the ALU now computes 3 × 5 + 2. Try another number, then apply or discard. Each visit to this line in a loop uses the same number.

The second input can also be set directly in the instruction editor. This changes the format of **all** uses of that instruction. Use `rd, ra, imm` for the immediate form. The signed 12-bit number (−2048 to 2047) is extended to the core width. The diagram shows the unsigned bus pattern.

## From exercise to project

Choose **Design → Create an instruction step by step**. Start with a 16-bit core and four registers. The example MAC multiplies r1 by r2 and adds the old value of r3. With inputs 3, 4 and 2, the expected OUT is 14. Change **+ rd** to **− rd** and keep 14 as the target. All three execution modes now agree on 10 and the target check fails. Enter 10 and run again.

The wizard compares final architectural state for one program. It checks that your instruction runs and that OUT executes afterwards. It does not prove that OUT depends on the instruction or that every input works. Check the first execution cycle and machine word in the report. **Inspect in designer** opens a temporary copy. Save it as .isa.json to keep edits made there. The optional expectedOut field carries the target into the IDE test. **Clear target** restores replay tests. Wizard drafts are saved separately on this device.

After checking or reviewing an exercise on numbers, decoding, registers, memory, branches or throughput, choose **Open this program in the designer**. Run the same 16-bit program, change an instruction and compare execution modes. **Back to exercise** keeps the original prediction and evidence. The designer uses a temporary copy. Save it as an .isa.json file before leaving to keep your edits. Cache, timing and verification exercises use separate experiments.

On Home, expand **My projects** with an active Verilog project. Give the copy a unique name. It stores source, tests, pin constraints and clock target locally, independently of the five recent projects. Opening a copy loads a working draft. Save edits under a new name to retain another version. Local copies do not include clock history or the course profile. Export a .chip file for backups or another device.

## My processor

Choose **Design → CPU map → Practice** to predict a register value or the next PC. The first exercise uses the next ADD, SUB, LD or JNZ in your trace, or the last one if you have passed them all. Programs without these events start with a separate example. Enter an unsigned decimal number. After checking, compare the execute and result cycles on the map.

A round ends when you solve one problem without help in each of four topics. A hint or a mistake triggers another exercise on that topic. After two assisted attempts the tutor can switch to another unfinished topic before returning. **Return to program** restores the original position. The browser or desktop profile saves progress locally by data width, shared across programs. Reopen Practice to resume. Clearing local storage removes progress. Practice runs offline using the Verilog simulator.

On the CPU map choose **End → Explain result**. Click a cycle in the explanation to open the corresponding block. **Why this OUT?** traces the latest committed write to r3. **This cycle** explains the current phase. **Branch** looks for the last JNZ through the selected cycle. The trace and bilingual reference work offline.

**Ask Qwen** optionally sends your question and the displayed simulation evidence to Ollama with `qwen3.5:4b`. This map feature requires the local provider in the desktop app. A browser needs access to localhost, which some browsers block for local files. The model cannot change the design from this panel. Check its wording against the linked cycles. The feature uses the existing model without fine-tuning.

Start with **Design → CPU map**. Choose **End** to run 15 + 1. Change **Data** from 4 to 8 bits at that same cycle and watch OUT change from 0 to 16. The ALU, registers and RAM words change width together. Instructions stay 10 bits wide. To inspect the carry, restart, select Arithmetic and choose Next active cycle.

Use **Edit code → Load ROM** to save a separate program locally. Try `LI r3, 7` followed by `HALT` on a new line. Programs support 16 instructions, constants from 0 to 15 and up to 192 clocks. OUT mirrors r3. Simulate and Verilog IDE open this independent core without requiring course completion. For halted programs the exported replay test records the observed output for regression testing. It cannot verify your intended answer.

Select **Memory** in the ROM menu, click **Arithmetic** on the chip and choose **Next active cycle**. With the completed memory exercise, the ALU shows 5 + 7 → 12. Advance one clock to see r0 change. Select **Memory** on the chip and jump to its next active cycle to follow the store, then the load. Green marks blocks used during this cycle. Gold marks your selection. This is a functional map, not a physical floorplan.

**Open chapter** takes you to the related exercise. Close it to return to the same bank and cycle (or the final cycle of a shorter program). With a validated adder you can switch the carry gate between OR and XOR on the chip. Both work because the two partial carries cannot be high together. **Checks** shows current results and links to all four chapters.

After starting a chapter, choose **Open core** on Home. Name your processor and return to any chapter by selecting its row. The course imports valid earlier chapter drafts from the same browser profile and origin on first use. Checkmarks in the chapter list record past achievements. The core view checks your current designs again.

All three programs run on the same Verilog circuit. The combined core uses eight copies of your validated one-bit adder cell, four writable eight-bit registers and eight bytes of RAM. The individual four-bit labs still illustrate overflow. Choose a ROM bank, step through a program and compare results.

| Bank | Program | Expected result |
| --- | --- | --- |
| 0 | Chapter 4 loop | 1 + … + N for N from 1 to 5 |
| 1 | Chapter 1 instructions translated to register operations | r3 goes through 12, 19, 16 |
| 2 | Chapter 3 memory program | RAM[5] and r3 hold 12 |

The combined view starts each run from zero. In manual simulation select bank before reset and keep it stable during the run. Reset rewinds control and leaves registers and memory intact. After all checks pass, open the combined core in simulation or the IDE with seven tests. Save the generated HDL and tests as a .chip snapshot. IDE edits do not change the local course project.

## From lessons to an FPGA project

Open `release/chip-studio.html` in a browser for the offline edition. Use the desktop edition for local synthesis and routing. Save your current work as a `.chip` before starting a new project.

- **First circuit** lets you light a bulb with two switches. Try AND, then OR. Choose **How does this look in code?** for the first lesson or **Open workspace** to skip ahead. Replay the experiment from **Learn** without replacing your project.
- **Learn → Practice** offers nine topics with three variants each. Predict a value, check it, then read the trace. One correct prediction completes a topic on this device. Reviewing a solution earns no credit. Start with the five Verilog lessons or explore Tiny8 if you are new to logic. After passing a lesson, choose **Open solution in IDE** to keep your exact circuit and its tests.
- **Design** offers **Custom architecture**, a four-block CPU kit and a configurable RV32I core. Expand **Developer tools** for RISC-V sources, an editable Verilog starter or AI assistance. Choose **Examples and challenges** to browse the library.
- **Project flow** links the top module, schematic, assembly source, simulation and tests. **ROM image** exports the assembled program as 32-bit hex words. This file initializes program memory. An FPGA bitstream describes the hardware.
- **Implementation** in the desktop edition links to Icarus verification, Yosys synthesis and nextpnr routing for iCE40 HX8K. Use the correct CT256 pin constraints for your board. Inspect timing before saving a bitstream. Routing alone does not confirm that timing passed.
- **Export project** writes a folder on desktop or a ZIP in the browser. The package includes HDL, available program images, testbench and Icarus scripts when tests are present, Vivado and Quartus scripts, and PCF when supplied. Vivado clock constraints use the project target. Adapt device and pin assignments for the actual board. For editing in Chip Studio, keep the separate `.chip` file.

The app does not flash a connected board or fabricate an ASIC. The chip view estimates area and timing. It is not a foundry layout.

## My first CPU

Choose **Learn → First CPU**. Place the counter, program memory, calculator and register. Step through 15 + 4 on a four-bit core, widen the register to eight bits and repeat. Next, program three instructions to produce 12, 19 and 16 on consecutive clocks. A wrong intermediate value fails the check even if the last answer is correct.

Transfer a passing program to the 16-bit pipeline. The translator uses r1 for the accumulator and r2 for operands. It checks each result in the new simulation. Choose **Compare** to measure cycles on three cores. This checks one program, not general equivalence across word widths. The lab resumes locally and keeps workshop drafts separate. Save the translated design as .isa.json before closing if you edit it.

## Chapter 2 · Build an ALU

From Learn, choose **2 · Build an ALU** or continue from the last exercise in My first CPU. Pick gates for a half adder, then add carry-in and check all eight full-adder rows. Each gate selection changes generated Verilog. Four copies of the cell form a ripple-carry adder. Try 15 + 1 and 7 + 1 to separate unsigned carry from signed overflow. For subtraction, C means no borrow. Logic operations clear C and V.

The lab saves the current stage and gates locally. Answer the flags question to open the standalone 4-bit ALU in the IDE with five test groups. This module is separate from the first CPU. The carry diagram shows settled signals, without propagation delays.

## Chapter 3 · Memory and registers

Open **Learn → 3 · Memory** or continue from the flags exercise in chapter 2. Store one bit on a rising edge, hold it with EN off, then address four registers and eight RAM words. Click a cell or toggle its address bits. Reads are immediate. Writes require EN and a clock edge. The lab records the last four edges.

The five-instruction CPU uses your validated chapter 2 ALU or the reference ALU. Run the program, inspect the first mismatch, fix the load address and replay. OUT mirrors r3. The simulation starts with zeroed storage. Hardware reset only rewinds PC. Open the solved core and its regression test in the IDE. Stage and program persist locally. The individual bench values and clock history restart on reopening.

## Chapter 4 · CPU control

Choose **Learn → 4 · Control** or continue from the solved memory exercise. Follow the first IN instruction from ROM to IR and the register file. Predict both outcomes of a conditional branch. In the editor, replace the two comments to sum 1 through N. Step one edge or one instruction, inspect a failed input, or scrub the trace.

This core uses the chapter 2 ALU when available, four writable registers, eight RAM words and up to sixteen 10-bit instructions. Each instruction including HALT takes three clocks. The lab checks inputs 1 through 5, a zero counter in r0, N − 1 taken branches, the sum in r3 and termination within 192 clocks. A passing program opens in the IDE with five replay tests. Simulation starts with zeroed storage. Reset rewinds control only. Initialize any data you read on hardware.

## Computer architecture practice

Follow bits, instruction decoding, dependencies and addressing into branches and throughput. Programs run on the generated 16-bit core. Inspect a pipeline flush and then try the assembly loop below in your own design. The cache and setup exercises use isolated teaching models. The verification exercise compares two generated cores to find a counterexample to a faulty adder. These experiments introduce engineering checks. They do not replace formal verification, physical timing analysis or a full architecture curriculum.

## Design an instruction set

Open **Design → Core designer**. Run the example, select MIX and change the last operation from + rd to − rd. The core first computes 3 × 4, then combines it with the old destination value of 2. OUT changes from 14 to 10. Assign opcode 42 and inspect the instruction word `2a312000`. The assembler and generated Verilog decoder use the same definition. Rename a command in both the table and your assembly program.

The core uses a custom ISA, independent of ARM and RISC-V. Its datapath has 16 or 32 bits and 4, 8 or 16 registers including read-only r0. Each 32-bit instruction contains an 8-bit opcode, three 4-bit register fields and a signed 12-bit immediate. Branches target absolute instruction labels. RAM addresses wrap at 64 words. ROM holds up to 64 instructions. Use HALT to stop. Simulation records up to 256 clocks. The simulator starts storage at zero. Reset clears PC, OUT and any pending instruction. Initialize registers and RAM before reading them.

Choose **Microarchitecture → Pipeline**, then **Run → Compare**. The original example outputs 14 on all three cores. Single cycle takes 7 clocks, separate fetch and execution take 15, and overlapping them takes 8. HALT stops at decode, so only seven instructions retire. The comparison checks the program image, retired count, final PC, registers, RAM and OUT. It stays inconclusive on faults or cycle limits. Clock counts alone cannot predict wall time. These cores have no cache or branch predictor. Older designs default to single cycle.

Try this loop with the default instruction set. Choose **Show pipeline flush** to see why OUT is discarded on three taken branches before finally printing 10.

```asm
LI r1, 4
LI r2, 1
LI r3, 0
loop: ADD r3, r3, r1
SUB r1, r1, r2
BNE r1, r0, loop
OUT r3
HALT
```

**Save** in this editor writes the architecture and program to `.isa.json`. Use **Load** there to edit it again. **Open Verilog in IDE** creates a separate project with the generated core, program.hex and a replay test for normal termination. Edits to this snapshot do not update the ISA definition.

## Build your first processor without code

1. Choose **Build with blocks**. Drag each part into the matching socket or click a part and then its socket. The counter selects an instruction, the program memory supplies it, the calculator computes a value and the register stores it for the next clock.
2. Press **Step** three times. The default program loads 5, adds 4 and subtracts 2. The register should show 5, 9 and 7. The highlighted row is the next instruction.
3. Change the first operand to 15 and choose 4 bits. The second step now yields 3 because only the lowest four bits of 19 fit. Repeat at 8 bits to see 19.
4. **Open circuit and code in IDE** creates editable Verilog and a test that replays observed values. Save any existing project first. The kit draft stays separate from subsequent IDE edits.

The kit has fixed sockets and automatic connections. Its custom instruction format has a two-bit opcode and a four-bit operand (0–15). Programs contain one to eight instructions and stop automatically. The kit uses a separate architecture from RISC-V.

## Run a RISC-V program

1. Choose **RISC-V core**. In the simple view, select **Add numbers**, **Fibonacci numbers** or **Chasing lights**. Press **One step** twice to see 5 and 9 in the default sum. **Run** continues to the end. Each step runs until the next output write or halt. **Code and settings** reveals the same running circuit when paused. Custom programs and timing experiments open directly in the detailed view. The RV32I core comes with editable Verilog, 128–1024 bytes each for ROM and RAM, 4/8/16 LEDs and an optional cycle counter.
2. Select **Sum 1 to N** with **N** set to 5, **Clock** at 10 MHz and **RAM latency** at 60 ns. Press **Cycle** once to load 5 into register t0. Set a breakpoint on line 4 and press **Run** to stop before the addition. Clear the breakpoint and run to completion. The output and RAM at byte address 4 should both hold 15 after 25 cycles. The highlighted line is the current instruction. The terminal ecall stops the run before another edge.
3. Switch between registers, RAM and the last 64 OUT writes. Hover a register or memory word for hex. Try **Fibonacci** (55), **LED chase** (128) or **Time a loop** (11 ticks between two reads, including the first read). The timer example enables the counter automatically.
4. Choose **Custom program** or edit program.s directly. This accepts the built-in RISC-V assembler, labels and pseudo-instructions, not native desktop executables. Editing the configuration or code restarts the circuit. The draft stays on this device when local storage is available.
5. **Open project** to work on the generated HDL, program.s and data.hex with the schematic, debugger and chip view. Save your previous project first. A completed run of 1–5000 cycles also generates a regression test for the observed OUT and halt state. This checks repeatability, not whether your algorithm is correct.

| Byte address | How to use it |
| --- | --- |
| 0 | `lw t0, 0(zero)` reads N from the first RAM word. |
| 1024 | `sw a0, 1024(zero)` writes OUT. LEDs mirror the low bits. |
| 1028 | `lw t1, 1028(zero)` reads completed cycles with the timer enabled. |

### Follow three Fibonacci register writes

The bundled [program.s](../examples/riscv/program.s) starts with `a0 = 0` and
`a1 = 1`. Paste its contents into **Custom program** and use the detailed **Cycle**
button with **RAM latency** set to **1 cycle**. Starting from a fresh run, advance 19
cycles: the program has just stored the third Fibonacci number (1) in RAM
at byte address 8. The next three consecutive instructions update the pair
of Fibonacci numbers:

| Cycle | Instruction (byte PC) | Source register values before the step | Destination value after the step |
| --- | --- | --- | --- |
| 20 | `add t2, a0, a1` (0x14) | `a0 (x10) = 1`, `a1 (x11) = 2` | `t2 (x7) = 3` |
| 21 | `mv a0, a1` (0x18) | `a1 (x11) = 2` | `a0 (x10) = 2` |
| 22 | `mv a1, t2` (0x1c) | `t2 (x7) = 3` | `a1 (x11) = 3` |

The `mv` pseudo-instructions assemble to `addi` with an immediate of zero:
they copy a register rather than adding the two Fibonacci numbers again.
After the third step, `a0` and `a1` hold the next pair, 2 and 3. Keep
running: the program completes by writing 55 to OUT.

### Experiment with memory latency

Select **Measure a RAM read**, set 100 MHz and 60 ns, then press **Run**. Each cycle spans 10 ns. The program reads the hardware timer before and after a load, then subtracts the timer read overhead. OUT should be 6. The whole program takes 11 cycles for six instructions, including five stall cycles. Try 10 MHz and run again. OUT should drop to 1.

The generated Verilog holds the program counter and defers writes during blocking data RAM accesses. Each access takes at least one cycle, rounding latency up to a whole number of periods. The one-cycle option bypasses stalls. ROM, timer and OUT remain single-cycle. This model omits caches, pipelining and physical timing verification. Changing the clock or RAM setting rebuilds the circuit and restarts the run. In an exported project the wait count is fixed in the HDL.

**Playback** limits how quickly the host runs the simulation. A worker yields between short batches, pauses when the page becomes hidden and stops at 100,000 cycles. Use **Cycle** to see every intermediate state.

## Choose your workspace

Open a project and use **Learn / IDE** at the right of the navigation bar. Learn keeps the guided steps and hints. IDE adds a file explorer, module navigation, compiler diagnostics and a build log. Drag the dividers or focus one and use the arrow keys. The layout is remembered on this computer.

| IDE shortcut | Action |
| --- | --- |
| Ctrl+P | Find a source file, then press Enter |
| Ctrl+B | Toggle the project explorer |
| Ctrl+backtick | Toggle the bottom panel |
| Ctrl+Enter | Start Yosys synthesis in the desktop app |
| Ctrl+S | Save the current project as a .chip file |
| Ctrl+Space | List local declarations, modules and Verilog keywords |
| F12 or Ctrl+click | Go to a declaration |
| Shift+F12 | List references, including named ports in other files |

Try **Stopwatch → Code → stopwatch.v**. Hover over `.value` in `.value(ones)` to see the port width. Press F12 on the name to open its declaration in `digit.v`. Shift+F12 lists its uses. Select a row to jump back. Tab accepts an active completion. Hover over an unknown signal with a unique case-only match to apply a spelling correction.

Editor navigation covers module-level declarations and direct named connections in the supported Verilog subset. References inside functions, generated scopes and macro expansions may be incomplete. Widths rely on elaborated instances where available.

On macOS use Command in place of Ctrl. Click a diagnostic to jump to the source line. The editor retains undo and cursor state for up to 24 recently used tabs while the Code view is mounted.

The IDE console opens when a job starts. It shows the current stage and elapsed time, streams Yosys and nextpnr output, and displays Icarus results on completion. Use **Stop** to cancel. Choose a tool to revisit its latest log for the current design. Filter lines, turn off **Follow** to read earlier output, or save the unfiltered log snapshot with **↓ .log**. Open **Verify** for the full reports.

## Debug a running processor

Open **Tiny8 processor → Simulate → CPU debugger**. Click address **003** next to `ADD r1, r0`, then choose **Continue**. The orange row is the next instruction. The red dot stops execution before it runs. Select **Step** to see r1 change from 0 to 5. Continue again to reach the same instruction with r0 now holding 4. Switch to **3D chip** or **Waveforms** to inspect the same cycle.

On **RISC-V**, addresses count bytes. The **RAM** tab lists 64 words at four-byte intervals. Switch between HEX and unsigned DEC and hover over a changed value to see the previous value. Back and Step replay recorded frames, including input changes. Continue searches up to 256 frames per click and never extends a fixed test trace. Breakpoints survive a simulation restart and are cleared when the design is recompiled. The debugger recognizes the bundled processors by their signal names and memory layout.

## Check a design with two independent tools

Open **Tiny8 processor → Verify → Independent verification** in the desktop app. Both engines run offline in a worker. No separate HDL installation is needed.

* **Icarus Verilog → Run tests** generates a Verilog testbench from the same input changes, clocks and `expect` checks. Expand the log to see failed expectations. Try **The processor never halts** to see a failure. The generated bench initializes uninitialized registers to match Studio's zero-start convention. Use an explicit reset for hardware.
* **Yosys → Synthesize** flattens the design, runs generic synthesis and structural checks, and lists the resulting logic cells. A DFF stores one bit. A MUX selects between signals. Counts are before device mapping and do not establish FPGA fit or clock frequency.

After synthesis, choose **Compare RTL and synthesis**. Pick a shared output, then click drivers on the left or loads on the right in either pane. Each pane explores one cell and its neighbors. The RTL snapshot is flattened after process lowering. The gate snapshot uses generic Yosys synthesis. An arrow groups all bit connections between two cells. Constant literals are omitted. Use search to narrow large lists (up to 300 matches).

**nextpnr → Route** runs a separate iCE40 HX8K CT256 flow. Enter an integer target of 1–500 MHz, then open **Placement and timing**. Choose a critical path and select a delay segment to locate its destination. Orange marks path cells, blue marks I/O, and green shows other occupied tiles. The map shows placement, not individual routing tracks. Negative timing margin means the routed design misses the target even if routing succeeded. Designs without a clocked path have no Fmax.

The desktop app bundles YoWASP nextpnr-ice40 (ISC, roughly 235 MB unpacked). Yosys uses its built-in LUT mapping with AIG normalization. The Chip tab continues to show separate pre-synthesis estimates.

### Prepare an iCE40 HX8K CT256 bitstream

1. Open **Verify → CT256 pins**. Leave the field empty to explore automatic placement without generating a binary.
2. Select **Use port template** or import a PCF file up to 64 KB. Replace each `?` with the package pin from your board schematic. The editor accepts one `set_io signal PIN` per line and `#` comments. Assign each bus bit separately, e.g. `led[0]`. Other PCF options are unsupported. Save the PCF separately or save the project to keep both assignments and target frequency.
3. Set the target clock and click **Route**. Review the log and timing margin. IcePack produces a `.bin` for fully assigned designs after successful routing with no reported timing failure. Clocked designs also need a reported clock path. Changing the target or assignments invalidates the result.
4. Save the binary through the native file dialog. Chip Studio does not program the board. Package checks cannot verify your board wiring, voltage compatibility, or external timing constraints.

Use simple filenames such as `control.sv` without spaces or directories. Reports survive navigation between views. Source or test edits invalidate them. Frequency and pin changes invalidate only the FPGA report. Jobs can be cancelled and time out after 60 seconds. Logs show the last 32,000 characters.

Desktop dependencies include YoWASP Yosys (ISC) and @veriflow/iverilog-wasm (GPL-2.0-or-later). Before distributing binaries, review the included licenses and provide the corresponding sources. The Icarus build instructions are in `node_modules/@veriflow/iverilog-wasm/dist/SOURCE.md` at [this exact source revision](https://github.com/AlexMercer12138/iverilog/tree/75c777c993c2bbc6ffe7f9138f25a76e14db5325).

## The six steps

1. **Choose** a ready design, open a `.v` file, or describe what you want in plain words.
2. **Code**: errors are marked in the source and on the schematic, with advice on how to fix them.
3. **Schematic**: click any block to see what it does and which line created it; open modules to look inside.
4. **Simulate**: step the clock and follow the values wave by wave, travel back, read waveforms, see which lines ran.
5. **Verify**: short readable tests, coverage, and a fault finder that works without AI.
6. **Chip**: floorplan, clock speed, area, power and the critical path (pre-synthesis estimates).

New to Verilog? Try **First circuit** or open the lessons under **Help**. Projects can have several files, with `` `include `` and `` `ifdef ``.

Includes a complete RV32I RISC-V core that runs the assembly program you write. Export to Icarus, Vivado and Quartus adds a testbench made from your tests.

## Compare two moments in a simulation

Open Tiny8, choose **Simulate** and click **Pin A** before running the program. Under **Find by signal**, choose `out`, enter `15` and click **Forward**. The orange rows show which signals differ between the starting point and the selected moment B. The counter Δ measures clock cycles. Two input changes can share a cycle.

Click any waveform column, then use the arrow keys to step through the recording. Home and End jump to the first and last samples. **Expand** gives the recording more room. Use HEX, DEC, ± DEC (signed) or BIN to read a bus. Click a signal name to find its declaration in the editor. **VCD** saves the displayed signals across the whole recording with an illustrative time scale.

## Run it

Requires Node.js 22 or newer.

```bash
npm install
npm start          # build and open the app
npm run dev        # the same with live reload
npm run dist       # build an installer into release-app/
```

### AI tutor

Install [Ollama](https://ollama.com); the app starts it for you. Prefer another service? "Change AI" in the tutor panel offers Claude or any OpenAI-compatible API with your own key (your code is then sent to that service). If no model is installed, the app offers to download `qwen3.5:4b` (about 3.4 GB, fits a 6 GB graphics card). Everything except the tutor works without it.

## Checks

```bash
npm test               # engine, views and agent logic
npm run test:app       # drives the real Electron window
npm run build:standalone  # rebuilds release/chip-studio.html
npm run test:offline      # requires Edge on Windows or Chrome elsewhere
npm run eval:agent     # IDE tutor and CPU map evaluations (needs Ollama)
npm run eval:agent -- tests/live/map.eval.ts # two Qwen output explanations
```
