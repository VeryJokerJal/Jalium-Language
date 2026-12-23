#include <stdint.h>

uint32_t c_sum(const uint8_t *samples, uint32_t size) {
    uint32_t sum = 0;
    for (uint32_t i = 0; i < size; ++i) sum += samples[i];
    return sum;
}
