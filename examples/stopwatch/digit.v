// One decimal digit: counts 0 to 9, then starts again.
module digit(
  input            clk,
  input            reset,
  input            enable,
  output reg [3:0] value,
  output           carry      // 1 when the next digit should step
);
  always @(posedge clk) begin
    if (reset)       value <= 4'd0;
    else if (enable) value <= (value == 4'd9) ? 4'd0 : value + 4'd1;
  end

  assign carry = enable && (value == 4'd9);
endmodule
