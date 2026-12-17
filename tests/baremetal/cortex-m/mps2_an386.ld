/* Bare-metal Cortex-M4/M7 linker script for QEMU mps2-an386 / mps2-an500.
 *
 * MPS2 ZBT SSRAM1 starts at 0x00000000 (4 MiB) and SSRAM2 starts at 0x20000000 (4 MiB).
 * We enforce an automotive MCU-class budget window of 512 KiB Flash and 128 KiB RAM
 * so accidental binary or static RAM bloat fails deterministically at link time.
 */

ENTRY(Reset_Handler)

MEMORY
{
    FLASH (rx)  : ORIGIN = 0x00000000, LENGTH = 512K
    RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 128K
}

_msp_stack_size = 4096;

SECTIONS
{
    .isr_vector :
    {
        . = ALIGN(256);
        KEEP(*(.isr_vector))
        . = ALIGN(4);
    } > FLASH

    .text :
    {
        . = ALIGN(4);
        *(.text)
        *(.text.*)
        *(.rte_code)
        *(.rte_code.*)
        *(.os_code)
        *(.os_code.*)
        *(.glue_7)
        *(.glue_7t)
        *(.eh_frame)
        . = ALIGN(4);
        _etext = .;
    } > FLASH

    .rodata :
    {
        . = ALIGN(4);
        *(.rodata)
        *(.rodata.*)
        *(.data.rel.ro)
        *(.data.rel.ro.*)
        . = ALIGN(4);
    } > FLASH

    _sidata = LOADADDR(.data);

    .data :
    {
        . = ALIGN(4);
        _sdata = .;
        *(.data)
        *(.data.*)
        . = ALIGN(4);
        _edata = .;
    } > RAM AT> FLASH

    .bss (NOLOAD) :
    {
        . = ALIGN(4);
        _sbss = .;
        *(.bss)
        *(.bss.*)
        *(.os_vec)
        *(.os_vec.*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > RAM

    .stack (NOLOAD) :
    {
        . = ALIGN(8);
        _sstack_msp = .;
        . = . + _msp_stack_size;
        . = ALIGN(8);
        _estack_msp = .;
    } > RAM

    ASSERT(_estack_msp <= ORIGIN(RAM) + LENGTH(RAM), "Bare-metal RAM budget exceeded")

    /DISCARD/ :
    {
        *(.ARM.exidx*)
        *(.ARM.extab*)
        *(.note*)
    }
}
