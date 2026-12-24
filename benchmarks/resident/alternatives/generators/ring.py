def edit(s,h=2,stride=20,step=1):
    a=s.index('    struct job *job =')
    mark='''    if(rank<TEAM){
        for(size_t off=rank*STEP;off<bytes;off+=TEAM*STEP)
            (void)madvise((void*)(data+off),STEP,MADV_WILLNEED);
    }
'''.replace('TEAM',str(h)).replace('STEP',str(1<<stride))
    return s[:a]+mark+s[a:]
