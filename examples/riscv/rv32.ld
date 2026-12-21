ENTRY(_start)
PHDRS { code PT_LOAD FLAGS(5); }
SECTIONS {
  . = 0;
  .text : { KEEP(*(.text.start)) *(.text .text.*) } :code
  .data : { *(.data* .sdata* .rodata* .bss* .sbss* COMMON) }
  ASSERT(SIZEOF(.data) == 0, "Use stack variables only")
  ASSERT(SIZEOF(.text) <= 1024, "ROM overflow")
}
