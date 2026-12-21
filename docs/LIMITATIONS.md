# Simulation boundaries

| Area | Model and limits |
| --- | --- |
| HDL | Synthesizable Verilog subset with selected SystemVerilog syntax. Modules, parameters, functions, generate loops, combinational logic and clocked registers are supported. Width limit 256 bits and memory limit 4096 words. See the [detailed list in Russian](VERILOG_SUPPORT.md). |
| Timing | Inspect discrete clock transitions. Do not infer electrical behavior, propagation delays, setup or hold margins from highlighted wires. |
| C | One integer function, zero or one parameter, no pointers, arrays, headers, calls, multiplication or division. See [compiler limits](GUIDE.md#write-and-run-c-offline). |
| CPU | Teaching RV32I core and separately configurable architecture experiments. Programs must fit the configured memory and supported system behavior. |
| 3D | Illustrative layout. Resource, clock and power estimates depend on assumptions. See [estimates in Russian](ESTIMATES.md). |
| Hardware | Use independent synthesis, placement and timing reports for a specific FPGA target. No ASIC sign-off or fabrication guarantee. |

[Evidence and tests](VERIFICATION.md)
