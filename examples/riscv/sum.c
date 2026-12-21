// Freestanding RV32I. The startup code sets up the stack and stops the core.
__asm__(".section .text.start,\"ax\"\n"
        ".globl _start\n"
        "_start:\n"
        "  li sp, 256\n"
        "  lw a0, 0(zero)\n"
        "  call sum\n"
        "  sw a0, 1024(zero)\n"
        "  ecall\n"
        ".text\n");

unsigned sum(unsigned n) {
    volatile unsigned total = 0;
    while (n) {
        total += n;
        --n;
    }
    return total;
}
