`include "segments.vh"

// Turns a digit into the seven bars of a display, in the order gfedcba.
module seven_segment(
  input      [3:0] digit,
  output reg [6:0] bars
);
  always @(*) begin
    case (digit)
      4'd0: bars = `SEG_0;
      4'd1: bars = `SEG_1;
      4'd2: bars = `SEG_2;
      4'd3: bars = `SEG_3;
      4'd4: bars = `SEG_4;
      4'd5: bars = `SEG_5;
      4'd6: bars = `SEG_6;
      4'd7: bars = `SEG_7;
      4'd8: bars = `SEG_8;
      4'd9: bars = `SEG_9;
      default: bars = `SEG_OFF;
    endcase
  end
endmodule
