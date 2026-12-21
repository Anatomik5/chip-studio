// BROKEN: adds two 4-bit numbers. The sum needs 5 bits, and somebody
// connected the output twice.
module adder(
  input  [3:0] a,
  input  [3:0] b,
  output [4:0] sum
);
  wire [3:0] total = a + b;

  assign sum = total;
  assign sum = {1'b0, a};
endmodule
