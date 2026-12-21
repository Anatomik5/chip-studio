// BROKEN: this selector should output a, b or c, and 0 when sel = 3.
module selector(
  input      [1:0] sel,
  input      [3:0] a,
  input      [3:0] b,
  input      [3:0] c,
  output reg [3:0] y
);
  always @(*) begin
    case (sel)
      2'd0: y = a;
      2'd1: y = b
      2'd2: y = c;
    endcase
  end
endmodule
