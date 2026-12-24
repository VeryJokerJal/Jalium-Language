#pragma once
// Identical PNG codec in the CLI and Wasm worker. Exclude filesystem
// access, C++ wrappers and ancillary metadata (including embedded profiles).
#define LODEPNG_NO_COMPILE_DISK
#define LODEPNG_NO_COMPILE_ANCILLARY_CHUNKS
#define LODEPNG_NO_COMPILE_CPP
#include "vendor/lodepng.cpp"
