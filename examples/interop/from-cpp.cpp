#include "jal.h"
#include <array>
#include <cassert>
#include <cstdio>

int main() {
    std::array<uint8_t, 3> samples{10, 11, 12};
    const auto sum = jal_shift(samples.data(), samples.size(), 3);
    assert(jal_last_status() == 0 && sum == 42);
    assert((samples == std::array<uint8_t, 3>{13, 14, 15}));
    std::printf("%u\n", static_cast<unsigned>(sum));
}
