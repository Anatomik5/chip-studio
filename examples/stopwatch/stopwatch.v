// The whole stopwatch: two digits and two displays, connected together.
module stopwatch(
  input        clk,
  input        reset,
  input        run,
  output [6:0] tens_display,
  output [6:0] ones_display
);
  wire [3:0] ones, tens;
  wire       ones_carry;

  digit u_ones(.clk(clk), .reset(reset), .enable(run),        .value(ones), .carry(ones_carry));
  digit u_tens(.clk(clk), .reset(reset), .enable(ones_carry), .value(tens), .carry());

  seven_segment u_show_ones(.digit(ones), .bars(ones_display));
  seven_segment u_show_tens(.digit(tens), .bars(tens_display));
endmodule
