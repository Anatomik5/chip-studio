// BROKEN Tiny8: the code compiles, but the program never finishes.
//
// Instruction format (16 bits):
//   [15:12] opcode   [11:10] rd   [9:8] rs   [7:0] imm
//
// It should add 5 + 4 + 3 + 2 + 1, output 15 and halt. Find out why it does not.

module program_counter(
  input            clk,
  input            reset,
  input            hold,      // stay on the same instruction
  input            jump,
  input      [7:0] target,
  output reg [7:0] pc
);
  always @(posedge clk) begin
    if (reset)     pc <= 8'd0;
    else if (hold) pc <= pc;
    else if (jump) pc <= target;
    else           pc <= pc + 8'd1;
  end
endmodule

module program_rom(
  input      [7:0]  addr,
  output reg [15:0] instr
);
  always @(*) begin
    case (addr)
      8'd0: instr = 16'h1005;    // LDI r0, 5      counter
      8'd1: instr = 16'h1400;    // LDI r1, 0      sum
      8'd2: instr = 16'h1801;    // LDI r2, 1      constant one
      8'd3: instr = 16'h3400;    // ADD r1, r0     sum = sum + counter
      8'd4: instr = 16'h4200;    // SUB r0, r2     counter = counter - 1
      8'd5: instr = 16'h9003;    // JNZ r0, 3      repeat until counter is 0
      8'd6: instr = 16'hA400;    // OUT r1
      default: instr = 16'hF000; // HLT
    endcase
  end
endmodule

module control(
  input      [3:0] opcode,
  input            rd_is_zero,
  output reg       reg_write,
  output reg       use_imm,
  output reg       jump,
  output reg       out_write,
  output reg       halt
);
  always @(*) begin
    reg_write = 1'b0;
    use_imm   = 1'b0;
    jump      = 1'b0;
    out_write = 1'b0;
    halt      = 1'b0;
    case (opcode)
      4'h1: begin reg_write = 1'b1; use_imm = 1'b1; end           // LDI
      4'h2, 4'h3, 4'h4, 4'h5, 4'h6, 4'h7: reg_write = 1'b1;       // MOV ADD SUB AND OR XOR
      4'h8: jump = 1'b1;                                          // JMP
      4'h9: jump = !rd_is_zero;                                   // JNZ
      4'hA: out_write = 1'b1;                                     // OUT
      4'hF: halt = 1'b1;                                          // HLT
      default: ;                                                  // NOP
    endcase
  end
endmodule

module register_file(
  input        clk,
  input        write,
  input  [1:0] rd,
  input  [1:0] rs,
  input  [7:0] data,
  output [7:0] rd_value,
  output [7:0] rs_value
);
  reg [7:0] regs [0:3];

  always @(posedge clk)
    if (write) regs[rd] <= data;

  assign rd_value = regs[rd];
  assign rs_value = regs[rs];
endmodule

module alu(
  input      [3:0] opcode,
  input      [7:0] a,
  input      [7:0] b,
  output reg [7:0] result
);
  always @(*) begin
    case (opcode)
      4'h3:    result = a + b;
      4'h4:    result = b - a;
      4'h5:    result = a & b;
      4'h6:    result = a | b;
      4'h7:    result = a ^ b;
      default: result = b;       // LDI and MOV pass b through
    endcase
  end
endmodule

module tiny_cpu(
  input            clk,
  input            reset,
  output reg [7:0] out,
  output           halted,
  output     [7:0] pc
);
  wire [15:0] instr;
  wire [3:0]  opcode = instr[15:12];
  wire [1:0]  rd     = instr[11:10];
  wire [1:0]  rs     = instr[9:8];
  wire [7:0]  imm    = instr[7:0];

  wire [7:0] rd_value, rs_value, result;
  wire       reg_write, use_imm, jump, out_write;
  wire [7:0] operand = use_imm ? imm : rs_value;

  program_counter u_pc(.clk(clk), .reset(reset), .hold(halted), .jump(jump), .target(imm), .pc(pc));
  program_rom     u_rom(.addr(pc), .instr(instr));
  control         u_control(.opcode(opcode), .rd_is_zero(rd_value == 8'd0), .reg_write(reg_write),
                            .use_imm(use_imm), .jump(jump), .out_write(out_write), .halt(halted));
  register_file   u_regs(.clk(clk), .write(reg_write && !reset), .rd(rd), .rs(rs), .data(result),
                         .rd_value(rd_value), .rs_value(rs_value));
  alu             u_alu(.opcode(opcode), .a(rd_value), .b(operand), .result(result));

  always @(posedge clk) begin
    if (reset)          out <= 8'd0;
    else if (out_write) out <= rd_value;
  end
endmodule
