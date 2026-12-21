// Arithmetic and logic unit. op = {variant, funct3} as in the RISC-V manual.
module alu(
  input      [3:0]  op,
  input      [31:0] a,
  input      [31:0] b,
  output reg [31:0] result
);
  wire [4:0] shift = b[4:0];

  always @(*) begin
    case (op)
      4'b0000: result = a + b;
      4'b1000: result = a - b;
      4'b0001: result = a << shift;
      4'b0010: result = ($signed(a) < $signed(b)) ? 32'd1 : 32'd0;
      4'b0011: result = (a < b) ? 32'd1 : 32'd0;
      4'b0100: result = a ^ b;
      4'b0101: result = a >> shift;
      4'b1101: result = $signed(a) >>> shift;
      4'b0110: result = a | b;
      4'b0111: result = a & b;
      default: result = b;
    endcase
  end
endmodule

// Decides whether a conditional branch is taken.
module branch_unit(
  input      [2:0]  funct3,
  input      [31:0] a,
  input      [31:0] b,
  output reg        taken
);
  always @(*) begin
    case (funct3)
      3'b000:  taken = (a == b);
      3'b001:  taken = (a != b);
      3'b100:  taken = ($signed(a) < $signed(b));
      3'b101:  taken = ($signed(a) >= $signed(b));
      3'b110:  taken = (a < b);
      3'b111:  taken = (a >= b);
      default: taken = 1'b0;
    endcase
  end
endmodule
