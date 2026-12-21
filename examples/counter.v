// 4-bit counter: the smallest useful clocked circuit.
// enable = 1 lets it count, reset = 1 returns it to zero.
module counter(
  input            clk,
  input            reset,
  input            enable,
  output reg [3:0] count,
  output           last
);
  always @(posedge clk) begin
    if (reset)
      count <= 4'd0;
    else if (enable)
      count <= count + 4'd1;
  end

  assign last = (count == 4'd15);
endmodule
