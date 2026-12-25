/* Bare-metal Cortex-M4F (S32K144-class) static budget linker script.
 *
 * Enforces 512 KiB PFlash (0x00000000..0x0007FFFF) and 60 KiB contiguous SRAM
 * (SRAM_L + SRAM_U at 0x1FFF8000..0x20006FFF), strictly excluding the separate
 * 4 KiB FlexRAM region. Initialized .data counts toward both PFlash load (LMA)
 * and contiguous SRAM runtime (VMA).
 */

ENTRY(Reset_Handler)

MEMORY
{
    FLASH (rx)  : ORIGIN = 0x00000000, LENGTH = 512K
    RAM   (rwx) : ORIGIN = 0x1FFF8000, LENGTH = 60K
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

    ASSERT(LOADADDR(.data) + SIZEOF(.data) <= ORIGIN(FLASH) + LENGTH(FLASH), "Bare-metal PFlash 512 KiB budget exceeded")
    ASSERT(_estack_msp <= ORIGIN(RAM) + LENGTH(RAM), "Bare-metal contiguous 60 KiB SRAM budget exceeded")

    /DISCARD/ :
    {
        *(.ARM.exidx*)
        *(.ARM.extab*)
        *(.note*)
    }
}
