// Turns the 32 bits of an instruction into control signals.
module decoder(
  input      [31:0] instr,
  output reg [31:0] imm,
  output reg [3:0]  alu_op,
  output reg        reg_write,
  output reg        use_imm,
  output reg        use_pc,
  output reg        is_load,
  output reg        is_store,
  output reg        is_branch,
  output reg        is_jump,
  output reg        is_jalr,
  output reg        halt
);
  wire [2:0] funct3 = instr[14:12];

  // The number inside the instruction is scattered differently in each format.
  wire [31:0] imm_i = {{20{instr[31]}}, instr[31:20]};
  wire [31:0] imm_s = {{20{instr[31]}}, instr[31:25], instr[11:7]};
  wire [31:0] imm_b = {{19{instr[31]}}, instr[31], instr[7], instr[30:25], instr[11:8], 1'b0};
  wire [31:0] imm_u = {instr[31:12], 12'd0};
  wire [31:0] imm_j = {{11{instr[31]}}, instr[31], instr[19:12], instr[20], instr[30:21], 1'b0};

  always @(*) begin
    imm = imm_i;
    alu_op = 4'b0000;            // add
    reg_write = 1'b0;
    use_imm = 1'b1;
    use_pc = 1'b0;
    is_load = 1'b0;
    is_store = 1'b0;
    is_branch = 1'b0;
    is_jump = 1'b0;
    is_jalr = 1'b0;
    halt = 1'b0;
    case (instr[6:0])
      7'b0110011: begin          // add, sub, and, or, ...
        reg_write = 1'b1;
        use_imm = 1'b0;
        alu_op = {instr[30], funct3};
      end
      7'b0010011: begin          // addi, andi, slli, ...
        reg_write = 1'b1;
        alu_op = {instr[30] && (funct3 == 3'b101), funct3};
      end
      7'b0000011: begin          // lw, lh, lb
        reg_write = 1'b1;
        is_load = 1'b1;
      end
      7'b0100011: begin          // sw, sh, sb
        is_store = 1'b1;
        imm = imm_s;
      end
      7'b1100011: begin          // beq, bne, blt, ...
        is_branch = 1'b1;
        imm = imm_b;
      end
      7'b1101111: begin          // jal
        reg_write = 1'b1;
        is_jump = 1'b1;
        imm = imm_j;
      end
      7'b1100111: begin          // jalr
        reg_write = 1'b1;
        is_jump = 1'b1;
        is_jalr = 1'b1;
      end
      7'b0110111: begin          // lui
        reg_write = 1'b1;
        imm = imm_u;
        alu_op = 4'b1111;        // pass the number through
      end
      7'b0010111: begin          // auipc
        reg_write = 1'b1;
        imm = imm_u;
        use_pc = 1'b1;
      end
      7'b0001111: ;              // fence: nothing to do in this simple core
      default: halt = 1'b1;      // ecall, ebreak and unknown instructions stop the core
    endcase
  end
endmodule
