#include <cstdint>

class Amplifier {
public:
    explicit Amplifier(std::uint32_t gain) : gain_(gain) {}
    std::uint32_t apply(std::uint32_t sample) const noexcept {
        return sample * gain_;
    }
private:
    std::uint32_t gain_;
};

std::uint32_t cpp_scale(std::uint32_t sample, std::uint32_t gain) {
    return Amplifier(gain).apply(sample);
}
