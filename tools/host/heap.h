// The same allocation and handle rules serve the freestanding AOT runtime
// and a native window. No address is ever stored in guest-visible memory.
// The caller provides page_map, page_drop, byte_move and byte_fill.
typedef unsigned int HU;
typedef unsigned long long HSize;
typedef unsigned char HByte;
typedef struct {
    HByte *bytes;
    HU length, generation;
} HBlock;
typedef struct {
    HBlock *items;
    HSize used;
    HU slots, count, first, serial, selected;
} HState;
enum { HClosed=-3, HInvalid=-8, HExhausted=-9 };
#define HP_INLINE static inline __attribute__((always_inline))
HP_INLINE HU hload(const HByte *p){
    HU v;
    __builtin_memcpy(&v,p,4);
    return v;
}
HP_INLINE void hstore(HByte *p,HU v){__builtin_memcpy(p,&v,4);}
HP_INLINE HBlock *hfind(HState *s,HU i,HU generation){
    if(i>=s->slots||!generation||s->items[i].generation!=generation)return 0;
    return s->items+i;
}
HP_INLINE HU heap_dispatch(HState *s,void *api,HU op,HU cmd,HByte *p,HU size){
    HU selected=s->selected;
    s->selected=0;
    if(op==34||op==35){
        // Selection lasts for exactly one call. No allocation, release or
        // reentrant callback can leave behind a dangling transfer address.
        if(!selected||selected>=s->slots)return HClosed;
        HBlock *b=s->items+selected;
        if(cmd>b->length||size>b->length-cmd)return HInvalid;
        if(size){
            if(op==34)byte_move(p,b->bytes+cmd,size);
            else byte_move(b->bytes+cmd,p,size);
        }
        return 0;
    }
    if((op!=32&&op!=33)||size!=32)return HInvalid;
    if(op==33&&cmd==0){
        hstore(p,(HU)s->used);
        hstore(p+4,(HU)(s->used>>32));
        hstore(p+8,s->count);
        return 0;
    }
    HU i=hload(p),generation=hload(p+4),off=hload(p+8),n=hload(p+12),value=hload(p+16);
    if(op==32&&cmd==1){
        if(n>0x7fffffff||s->serial==0xffffffff)return HExhausted;
        HByte *bytes=n?(HByte*)page_map(api,n):0;
        if(n&&!bytes)return HExhausted;
        if(!s->first){
            // Grow only the directory. Existing payloads never move.
            HU old=s->slots,slots=old?old*2:16;
            HBlock *items=slots>old?(HBlock*)page_map(api,(HSize)slots*sizeof(HBlock)):0;
            if(!items){
                if(bytes)page_drop(api,bytes,n);
                return HExhausted;
            }
            if(old){
                byte_move((HByte*)items,(HByte*)s->items,old*sizeof(HBlock));
                page_drop(api,s->items,(HSize)old*sizeof(HBlock));
            }
            s->items=items;
            s->slots=slots;
            s->first=old?old:1;
            // An inactive entry stores the next available slot in length.
            for(HU j=s->first;j+1<slots;++j)items[j].length=j+1;
        }
        i=s->first;
        HBlock *item=s->items+i;
        s->first=item->length;
        item->bytes=bytes;
        item->length=n;
        item->generation=++s->serial;
        ++s->count;
        s->used+=n;
        hstore(p,i);
        hstore(p+4,item->generation);
        return 0;
    }
    HBlock *b=hfind(s,i,generation);
    if(!b)return HClosed;
    HU old=b->length;
    if(op==32){
        if(cmd!=2)return HInvalid;
        if(n>0x7fffffff)return HExhausted;
        if(old==n)return 0;
        // Install a replacement only once all failure points have passed.
        // New and newly exposed bytes are zeroed by the OS.
        HByte *bytes=n?(HByte*)page_map(api,n):0;
        if(n&&!bytes)return HExhausted;
        if(old&&n)byte_move(bytes,b->bytes,old<n?old:n);
        if(old)page_drop(api,b->bytes,old);
        s->used=s->used-old+n;
        b->bytes=bytes;
        b->length=n;
        return 0;
    }
    if(cmd==1){hstore(p+28,old);return 0;}
    if(cmd==2){
        if(old)page_drop(api,b->bytes,old);
        b->bytes=0;
        b->generation=0;
        b->length=s->first;
        s->first=i;
        s->used-=old;
        if(!--s->count){
            page_drop(api,s->items,(HSize)s->slots*sizeof(HBlock));
            s->items=0;
            s->slots=s->first=0;
        }
        return 0;
    }
    if(off>old||n>old-off)return HInvalid;
    if(cmd==3){s->selected=i;return 0;}
    if((cmd==4||cmd==5)&&n!=1)return HInvalid;
    if((cmd==6||cmd==7)&&n!=4)return HInvalid;
    if(cmd==4)hstore(p+28,b->bytes[off]);
    else if(cmd==5)b->bytes[off]=(HByte)value;
    else if(cmd==6)hstore(p+28,hload(b->bytes+off));
    else if(cmd==7)hstore(b->bytes+off,value);
    else if(cmd==8){if(n)byte_fill(b->bytes+off,(HByte)value,n);}
    else if(cmd==9){
        HBlock *dst=hfind(s,value,hload(p+20));
        HU to=hload(p+24);
        if(!dst)return HClosed;
        if(to>dst->length||n>dst->length-to)return HInvalid;
        if(n)byte_move(dst->bytes+to,b->bytes+off,n);
    }else return HInvalid;
    return 0;
}
#undef HP_INLINE
