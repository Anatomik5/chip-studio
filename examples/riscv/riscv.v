// RISC-V processor (RV32I): one instruction per clock cycle.
//
// Each cycle: fetch the instruction at pc, decode it, read two registers,
// compute, access memory if needed, write the result back, choose the next pc.
//
// The program is in program.s. Storing a word to address 0x400 sends it to "out".
module riscv(
  input             clk,
  input             reset,
  output reg [31:0] pc,
  output reg [31:0] out,
  output            halted
);
  wire [31:0] instr, imm, rs1_value, rs2_value, result, load_value;
  wire [3:0]  alu_op;
  wire        reg_write, use_imm, use_pc, is_load, is_store, is_branch, is_jump, is_jalr, taken;

  wire [2:0]  funct3   = instr[14:12];
  wire [31:0] pc_next  = pc + 32'd4;
  wire [31:0] operand1 = use_pc ? pc : rs1_value;
  wire [31:0] operand2 = use_imm ? imm : rs2_value;

  program_memory u_program(.addr(pc), .instr(instr));
  decoder u_decoder(.instr(instr), .imm(imm), .alu_op(alu_op), .reg_write(reg_write), .use_imm(use_imm), .use_pc(use_pc),
                    .is_load(is_load), .is_store(is_store), .is_branch(is_branch), .is_jump(is_jump), .is_jalr(is_jalr), .halt(halted));
  registers u_regs(.clk(clk), .write(reg_write && !reset), .rd(instr[11:7]), .rs1(instr[19:15]), .rs2(instr[24:20]),
                   .data(is_load ? load_value : is_jump ? pc_next : result), .rs1_value(rs1_value), .rs2_value(rs2_value));
  alu u_alu(.op(alu_op), .a(operand1), .b(operand2), .result(result));
  branch_unit u_branch(.funct3(funct3), .a(rs1_value), .b(rs2_value), .taken(taken));
  wire to_output = (result == 32'h400);
  data_memory u_data(.clk(clk), .write(is_store && !to_output && !reset), .funct3(funct3), .addr(result), .store(rs2_value), .load(load_value));

  always @(posedge clk) begin
    if (reset)                   pc <= 32'd0;
    else if (halted)             pc <= pc;
    else if (is_jalr)            pc <= {result[31:1], 1'b0};
    else if (is_jump)            pc <= pc + imm;
    else if (is_branch && taken) pc <= pc + imm;
    else                         pc <= pc_next;
  end

  always @(posedge clk) begin
    if (reset)                      out <= 32'd0;
    else if (is_store && to_output) out <= rs2_value;
  end
endmodule
