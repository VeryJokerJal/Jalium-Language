// Untimed independent consumer of a measured plan. Materialize every
// aligned member, then decode it from its stored frequency table. Compare
// every byte with the input, including low-frequency symbols and padding.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

enum { header = 16384, total = 1u<<30, prefix = 12 };
struct row { uint32_t raw, bits, stored, offset, freq[256]; };
struct node { uint32_t weight; int child[2]; uint64_t path; unsigned depth; };
struct tree { struct node nodes[511]; int root; };
#define CHECK(test) do { if (!(test)) { fprintf(stderr,"roundtrip failed at %d\n",__LINE__); exit(1); } } while (0)

// Resolve equal weights by node index, leaves first. A simple search
// keeps this independent of both heap implementations in the planners.
static int lowest(const struct tree *tree, int n) {
    int best = -1;
    for (int i=0; i<n; ++i)
        if (tree->nodes[i].weight && (best<0 || tree->nodes[i].weight < tree->nodes[best].weight))
            best = i;
    return best;
}
static void build(struct tree *tree, const uint32_t *freq) {
    memset(tree,0,sizeof(*tree));
    struct node *nodes = tree->nodes;
    for (int i=0; i<256; ++i) nodes[i].weight = freq[i];
    for (int n=256; ; ++n) {
        int a = lowest(tree,n);
        CHECK(a >= 0);
        unsigned w = nodes[a].weight;
        nodes[a].weight = 0;
        int b = lowest(tree,n);
        if (b < 0) { tree->root = a; break; }
        CHECK(n < 511);
        nodes[n].weight = w + nodes[b].weight;
        nodes[n].child[0] = a;
        nodes[n].child[1] = b;
        nodes[b].weight = 0;
    }
    for (int i=tree->root; i>=256; --i) {
        CHECK(nodes[i].depth < 56);
        for (uint64_t bit=0; bit<2; ++bit) {
            struct node *leaf = &nodes[nodes[i].child[bit]];
            leaf->depth = nodes[i].depth+1;
            leaf->path = nodes[i].path | (bit<<nodes[i].depth);
        }
    }
}

static void encode(const struct row *row, const uint8_t *src, uint8_t *dst) {
    if (row->raw == row->stored) { memcpy(dst,src,row->raw); return; }
    struct tree tree;
    build(&tree,row->freq);
    memcpy(dst,row->freq,1024);
    uint64_t bits = 0;
    unsigned used = 0, p = 1024;
    for (unsigned i=0; i<row->raw; ++i) {
        const struct node *sym = tree.nodes + src[i];
        bits |= sym->path << used;
        used += sym->depth;
        while (used>=8) {
            CHECK(p<row->stored);
            dst[p++] = (uint8_t)bits;
            bits >>= 8;
            used -= 8;
        }
    }
    CHECK((p-1024)*8+used == row->bits);
    if (used) { CHECK(p<row->stored); dst[p++] = (uint8_t)bits; }
    CHECK(p == row->stored);
}

static void verify(const struct row *row, const uint8_t *src, const uint8_t *stored) {
    if (row->raw == row->stored) { CHECK(!memcmp(src,stored,row->raw)); return; }
    struct tree tree;
    build(&tree,(const uint32_t *)stored);
    const struct node *nodes = tree.nodes;
    uint16_t table[1<<prefix];
    for (unsigned word=0; word<(1<<prefix); ++word) {
        int i=tree.root;
        for (int k=0; i>=256 && k<prefix; ++k) i=nodes[i].child[(word>>k)&1];
        table[word] = i;
    }
    unsigned consumed = 0;
    const uint8_t *payload = stored+1024;
    for (unsigned i=0; i<row->raw; ++i) {
        unsigned p = consumed>>3;
        uint64_t word = 0;
        if (p+8 <= row->stored-1024) memcpy(&word,payload+p,8);
        else memcpy(&word,payload+p,row->stored-1024-p);
        word >>= consumed&7;
        int n = table[word&((1<<prefix)-1)];
        while (n>=256) n=nodes[n].child[(word>>nodes[n].depth)&1];
        CHECK(n == src[i]);
        consumed += nodes[n].depth;
        CHECK(consumed <= row->bits);
    }
    CHECK(consumed == row->bits);
}

int main(int argc, char **argv) {
    struct stat st;
    CHECK(argc==2 && !fstat(0,&st) && st.st_size==header+total);
    const uint8_t *input=mmap(NULL,st.st_size,PROT_READ,MAP_PRIVATE,0,0);
    CHECK(input!=MAP_FAILED);
    const uint32_t *ends=(const uint32_t *)input;
    unsigned files=ends[0], size=0, compressed=0, raw=0;
    struct row rows[256];
    FILE *file=fopen(argv[1],"rb");
    CHECK(files && files<=256 && file && fread(rows,sizeof(*rows),files,file)==files);
    CHECK(fgetc(file)==EOF && !fclose(file));
    for (unsigned f=0; f<files; ++f) {
        const struct row *r=rows+f;
        CHECK(r->offset==size && r->raw && r->raw <= (1u<<27) && r->raw <= total-raw);
        CHECK(r->stored==r->raw || (r->stored<r->raw && r->stored==1024+(r->bits+7)/8));
        size += (r->stored+4095)&~4095u;
        compressed += r->stored<r->raw;
        raw += r->raw;
        CHECK(raw==ends[1+f]);
    }
    CHECK(raw==total);
    uint8_t *packed=calloc(1,size);
    CHECK(packed);
    for (unsigned f=0; f<files; ++f)
        encode(rows+f,input+header+ends[1+f]-rows[f].raw,packed+rows[f].offset);
    for (unsigned f=0; f<files; ++f) {
        verify(rows+f,input+header+ends[1+f]-rows[f].raw,packed+rows[f].offset);
        for (unsigned p=rows[f].offset+rows[f].stored; p%4096; ++p) CHECK(!packed[p]);
    }
    printf("%u %u %u %u\n",files,compressed,raw,size);
    free(packed);
    return 0;
}
