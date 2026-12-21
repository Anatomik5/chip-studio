// 32 registers. Register 0 always reads as zero.
module registers(
  input         clk,
  input         write,
  input  [4:0]  rd,
  input  [4:0]  rs1,
  input  [4:0]  rs2,
  input  [31:0] data,
  output [31:0] rs1_value,
  output [31:0] rs2_value
);
  reg [31:0] regs [0:31];

  always @(posedge clk)
    if (write && rd != 5'd0) regs[rd] <= data;

  assign rs1_value = (rs1 == 5'd0) ? 32'd0 : regs[rs1];
  assign rs2_value = (rs2 == 5'd0) ? 32'd0 : regs[rs2];
endmodule

// 64 instructions, loaded from the program file.
module program_memory(
  input  [31:0] addr,
  output [31:0] instr
);
  reg [31:0] rom [0:63];
  initial $readmemh("program.hex", rom);
  assign instr = rom[addr[7:2]];
endmodule

// 64 words of data. Bytes and halves are merged into the word around them.
module data_memory(
  input             clk,
  input             write,
  input      [2:0]  funct3,
  input      [31:0] addr,
  input      [31:0] store,
  output reg [31:0] load
);
  reg [31:0] ram [0:63];

  wire [31:0] word    = ram[addr[7:2]];
  wire [4:0]  offset  = {addr[1:0], 3'b000};
  wire [31:0] shifted = word >> offset;
  wire [31:0] mask    = (funct3[1:0] == 2'b00) ? 32'h000000FF : (funct3[1:0] == 2'b01) ? 32'h0000FFFF : 32'hFFFFFFFF;
  wire [31:0] merged  = (word & ~(mask << offset)) | ((store & mask) << offset);

  always @(posedge clk)
    if (write) ram[addr[7:2]] <= merged;

  always @(*) begin
    case (funct3)
      3'b000:  load = {{24{shifted[7]}}, shifted[7:0]};      // lb
      3'b001:  load = {{16{shifted[15]}}, shifted[15:0]};    // lh
      3'b100:  load = {24'd0, shifted[7:0]};                 // lbu
      3'b101:  load = {16'd0, shifted[15:0]};                // lhu
      default: load = shifted;                               // lw
    endcase
  end
endmodule
