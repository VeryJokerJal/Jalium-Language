#include "jal.h"
#include <assert.h>
#include <stdio.h>

int main(void) {
    uint32_t answer = jal_add(40, 2);
    assert(answer == 42 && jal_last_status() == 0);
    assert(jal_add(UINT32_MAX, 1) == 0 && jal_last_status() == 71);
    assert(jal_scale(3.5, 12.0) == 42.0 && jal_last_status() == 0);
    printf("%u\n", (unsigned)answer);
    return 0;
}
