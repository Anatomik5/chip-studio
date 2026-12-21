# Fibonacci numbers: 0 1 1 2 3 5 8 ...
# Change the program and watch the processor run it.

        li   a0, 0          # current number
        li   a1, 1          # next number
        li   t0, 10         # how many steps
        li   t1, 0          # where to store

loop:   sw   a0, 0(t1)      # remember the current number
        add  t2, a0, a1     # sum of the two
        mv   a0, a1
        mv   a1, t2
        addi t1, t1, 4      # next memory word
        addi t0, t0, -1
        bnez t0, loop       # repeat until t0 is zero

        li   t3, 0x400      # address of the output
        sw   a0, 0(t3)      # show the result: 55
        ecall               # stop
