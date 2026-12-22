#include <charconv>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <ranges>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace {

constexpr int PRIMES_LIMIT    = 8000000;
constexpr int FIBONACCI_N     = 43;
constexpr int MANDEL_SIZE     = 2048;
constexpr int MANDEL_MAX_ITER = 256;
constexpr int TREE_MIN_DEPTH  = 4;
constexpr int TREE_LONG_DEPTH = 20;
constexpr int TREE_SHORT_MAX  = 16;
constexpr int KNUC_LENGTH     = 3000000;
constexpr std::uint32_t KNUC_SEED = 123456789u;
constexpr int KNUC_PROBES     = 1024;
constexpr std::string_view KNUC_QUERY = "GGTATTTTAATTTATAGT";
constexpr int TEXT_ROUNDS     = 2000;
constexpr int TEXT_TOKENS     = 4096;
constexpr std::uint32_t TEXT_SEED = 521288629u;
constexpr int DISPATCH_CALLS  = 64000000;
constexpr std::uint32_t DISPATCH_SEED = 88675123u;
constexpr int DISPATCH_OBJECTS = 64;
constexpr int DISPATCH_KINDS  = 6;

double now() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

void report(const char* name, long long checksum, double secs) {
    std::printf("%s %lld %.3f\n", name, checksum, secs);
}

std::uint32_t xorshift(std::uint32_t x) {
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    return x;
}

bool is_prime(int n) {
    if (n < 2) return false;
    if (n < 4) return true;
    if (n % 2 == 0 || n % 3 == 0) return false;
    for (int i = 5; i * i <= n; i += 6)
        if (n % i == 0 || n % (i + 2) == 0) return false;
    return true;
}

long long bench_primes(int limit) {
    long long count = 0;
    for (int i = 2; i < limit; i++)
        if (is_prime(i)) count++;
    return count;
}

long long fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

long long bench_mandelbrot(int size) {
    long long checksum = 0;
    for (int py = 0; py < size; py++) {
        double cy = static_cast<double>(py) / size * 3.0 - 1.5;
        for (int px = 0; px < size; px++) {
            double cx = static_cast<double>(px) / size * 3.0 - 2.0;
            double zx = 0.0, zy = 0.0;
            int iter = 0;
            while (iter < MANDEL_MAX_ITER && zx * zx + zy * zy <= 4.0) {
                double nx = zx * zx - zy * zy + cx;
                zy = 2.0 * zx * zy + cy;
                zx = nx;
                iter++;
            }
            checksum += iter;
        }
    }
    return checksum;
}

struct Node {
    Node* left;
    Node* right;
    long long item;
};

Node* make_tree(long long item, int depth) {
    Node* n = new Node;
    n->item = item;
    if (depth == 0) { n->left = n->right = nullptr; return n; }
    n->left = make_tree(2 * item + 1, depth - 1);
    n->right = make_tree(2 * item + 2, depth - 1);
    return n;
}

long long check_tree(const Node* n) {
    if (!n->left) return n->item;
    return n->item + check_tree(n->left) + check_tree(n->right);
}

void free_tree(Node* n) {
    if (n->left) { free_tree(n->left); free_tree(n->right); }
    delete n;
}

long long bench_binary_trees(int long_depth, int short_max) {
    long long checksum = 0;
    Node* long_lived = make_tree(0, long_depth);
    for (int d = TREE_MIN_DEPTH; d <= short_max; d += 2) {
        int iters = 1 << (short_max - d + TREE_MIN_DEPTH);
        for (int i = 0; i < iters; i++) {
            Node* t = make_tree(i + 1, d);
            checksum += check_tree(t);
            free_tree(t);
        }
        checksum += check_tree(long_lived);
    }
    free_tree(long_lived);
    return checksum;
}

long long bench_knucleotide(int length) {
    std::string seq(length, '\0');
    std::uint32_t x = KNUC_SEED;
    for (int i = 0; i < length; i++) {
        x = xorshift(x);
        std::uint32_t r = x >> 24;
        seq[i] = r < 77 ? 'A' : r < 128 ? 'C' : r < 179 ? 'G' : 'T';
    }
    std::string_view sv = seq;
    int step = (length - 18) / (KNUC_PROBES - 1);
    long long checksum = 0;
    for (int k : {1, 2, 3, 4, 6, 12, 18}) {
        std::unordered_map<std::string_view, int> counts;
        auto lookup = [&counts](std::string_view key) -> long long {
            auto it = counts.find(key);
            return it != counts.end() ? it->second : 0;
        };
        for (int i = 0; i + k <= length; i++) counts[sv.substr(i, k)]++;
        checksum += counts.size();
        for (const auto& [key, c] : counts) checksum += static_cast<long long>(c) * c;
        for (int j = 0; j < KNUC_PROBES; j++)
            checksum += (j + 1) * lookup(sv.substr(static_cast<std::size_t>(j) * step, k));
        checksum += lookup(KNUC_QUERY.substr(0, k));
    }
    return checksum;
}

long long bench_text(int rounds, int tokens) {
    std::string buf;
    std::uint32_t x = TEXT_SEED;
    long long total = 0;
    long long sum = 0;
    for (int r = 0; r < rounds; r++) {
        buf.clear();
        for (int i = 0; i < tokens; i++) {
            x = xorshift(x);
            int v = static_cast<int>((x >> 4) >> ((x & 7) * 4));
            if (x & 8) v = -v;
            if (i > 0) buf += ' ';
            char digits[16];
            buf.append(digits, std::to_chars(digits, digits + sizeof digits, v).ptr);
        }
        total += buf.size();
        for (auto part : buf | std::views::split(' ')) {
            std::string_view tok(part);
            int v = 0;
            std::from_chars(tok.data(), tok.data() + tok.size(), v);
            sum += v;
        }
    }
    return total + std::llabs(sum);
}

struct Op {
    explicit Op(std::uint32_t p) : p(p) {}
    virtual ~Op() = default;
    virtual std::uint32_t apply(std::uint32_t a) const = 0;
    std::uint32_t p;
};

struct Add final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return a + p; }
};

struct Xor final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return a ^ p; }
};

struct Mul final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return a * p; }
};

struct Shift final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return (a ^ (a >> 5)) + p; }
};

struct Rotate final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return ((a << 3) | (a >> 29)) ^ p; }
};

struct Not final : Op {
    using Op::Op;
    std::uint32_t apply(std::uint32_t a) const override { return ~a + p; }
};

std::unique_ptr<Op> make_op(int kind, std::uint32_t p) {
    switch (kind) {
        case 0: return std::make_unique<Add>(p);
        case 1: return std::make_unique<Xor>(p);
        case 2: return std::make_unique<Mul>(p);
        case 3: return std::make_unique<Shift>(p);
        case 4: return std::make_unique<Rotate>(p);
        default: return std::make_unique<Not>(p);
    }
}

long long bench_dispatch(int calls) {
    std::vector<std::unique_ptr<Op>> ops;
    std::uint32_t x = DISPATCH_SEED;
    for (int i = 0; i < DISPATCH_OBJECTS; i++) {
        x = xorshift(x);
        ops.push_back(make_op(i % DISPATCH_KINDS, (x >> 16) | 1u));
    }
    std::uint32_t acc = x;
    long long total = 0;
    for (int i = 0; i < calls; i++) {
        acc = ops[((acc >> 16) ^ acc ^ static_cast<std::uint32_t>(i)) & (DISPATCH_OBJECTS - 1)]->apply(acc);
        total += acc & 0xFF;
    }
    return total + acc;
}

}

int main() {
    double t;
    long long r;
    t = now(); r = bench_primes(PRIMES_LIMIT);                          report("primes", r, now() - t);
    t = now(); r = fib(FIBONACCI_N);                                  report("fib", r, now() - t);
    t = now(); r = bench_mandelbrot(MANDEL_SIZE);                       report("mandelbrot", r, now() - t);
    t = now(); r = bench_binary_trees(TREE_LONG_DEPTH, TREE_SHORT_MAX); report("binarytrees", r, now() - t);
    t = now(); r = bench_knucleotide(KNUC_LENGTH);                      report("knucleotide", r, now() - t);
    t = now(); r = bench_text(TEXT_ROUNDS, TEXT_TOKENS);                report("text", r, now() - t);
    t = now(); r = bench_dispatch(DISPATCH_CALLS);                      report("dispatch", r, now() - t);
    return 0;
}
