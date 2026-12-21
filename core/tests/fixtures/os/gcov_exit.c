/** @file Publish LLVM counters at observed Linux test exits. */
extern int __llvm_profile_write_file(void);

extern void __real__exit(int status) __attribute__((noreturn));
void __wrap__exit(int status) __attribute__((noreturn));

void __wrap__exit(int status)
{
    /* Successful OS shutdown uses _exit after stopping its workers. Selected
     * DET and host lock fixtures also observe synchronous fatal exits. */
    if (status == 0
#ifdef AUTOSAR_GCOV_FATAL_EXIT
        || (status == 134)
#endif
#ifdef AUTOSAR_GCOV_DISABLED_FIRST_START
        /* The lifecycle fixture exits with E_OS_DISABLEDINT before starting workers. */
        || (status == 9)
#endif
    ) {
        if (__llvm_profile_write_file() != 0) {
            __real__exit(1);
        }
    }
    __real__exit(status);
}
