// Traffic light: a finite state machine with a timer.
// Every state lasts a fixed number of clock cycles.
module traffic_light(
  input      clk,
  input      reset,
  output reg red,
  output reg yellow,
  output reg green
);
  localparam RED = 2'd0, GREEN = 2'd1, YELLOW = 2'd2;

  reg [1:0] state;
  reg [2:0] timer;

  // When the timer runs out, move to the next state.
  always @(posedge clk) begin
    if (reset) begin
      state <= RED;
      timer <= 3'd4;
    end else if (timer != 3'd0) begin
      timer <= timer - 3'd1;
    end else begin
      case (state)
        RED:     begin state <= GREEN;  timer <= 3'd3; end
        GREEN:   begin state <= YELLOW; timer <= 3'd1; end
        default: begin state <= RED;    timer <= 3'd4; end
      endcase
    end
  end

  // The lamps depend only on the state.
  always @(*) begin
    red    = (state == RED);
    yellow = (state == YELLOW);
    green  = (state == GREEN);
  end
endmodule
