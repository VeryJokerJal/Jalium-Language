// Diagnostic observer for the laboratory Mac. Uses the system's private
// libIOReport outside both the compiler and all timed benchmark binaries.
// It records machine-wide histograms, never per-process DRAM byte counts.
#include <CoreFoundation/CoreFoundation.h>
#include <errno.h>
#include <inttypes.h>
#include <spawn.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/resource.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;
typedef struct IOReportSubscription *Subscription;
extern CFMutableDictionaryRef IOReportCopyChannelsInGroup(
    CFStringRef, CFStringRef, uint64_t, uint64_t, uint64_t);
extern Subscription IOReportCreateSubscription(
    void *, CFMutableDictionaryRef, CFMutableDictionaryRef *, uint64_t, CFTypeRef);
extern CFDictionaryRef IOReportCreateSamples(Subscription, CFMutableDictionaryRef, CFTypeRef);
extern CFStringRef IOReportChannelGetChannelName(CFDictionaryRef);
extern CFStringRef IOReportChannelGetUnitLabel(CFDictionaryRef);
extern int IOReportStateGetCount(CFDictionaryRef);
extern CFStringRef IOReportStateGetNameForIndex(CFDictionaryRef, int);
extern int64_t IOReportStateGetResidency(CFDictionaryRef, int);

enum { states=32, sources=9, windows=3 };
static const char *const names[sources] = {
    "AMCC RD", "AMCC WR", "AMCC RD+WR", "EACC0 RD", "EACC0 WR", "EACC0 RD+WR",
    "PACC0 RD", "PACC0 WR", "PACC0 RD+WR"
};
struct reading {
    uint64_t begin, end;
    CFDictionaryRef sample;
    uint64_t counters[sources][states];
};

static int equal(CFStringRef text, const char *name) {
    char buf[128];
    return text && CFStringGetCString(text,buf,sizeof(buf),kCFStringEncodingUTF8)
           && !strcmp(name,buf);
}

static uint64_t now(void) {
    return clock_gettime_nsec_np(CLOCK_MONOTONIC);
}

static int snapshot(struct reading *point, Subscription s, CFMutableDictionaryRef channels) {
    point->begin=now();
    point->sample=IOReportCreateSamples(s,channels,NULL);
    point->end=now();
    return point->sample!=NULL;
}

static void background(uint64_t n) {
    struct timespec left={(time_t)(n/1000000000),(long)(n%1000000000)};
    while (nanosleep(&left,&left) && errno==EINTR) {}
}

static int decode(struct reading *point) {
    CFArrayRef array=CFDictionaryGetValue(point->sample,CFSTR("IOReportChannels"));
    if (!array) return 0;
    unsigned seen=0;
    for (CFIndex i=0; i<CFArrayGetCount(array); ++i) {
        CFDictionaryRef channel=CFArrayGetValueAtIndex(array,i);
        CFStringRef name=IOReportChannelGetChannelName(channel);
        for (unsigned k=0;k<sources;++k) {
            if (!equal(name,names[k])) continue;
            if ((seen & (1u<<k)) || !equal(IOReportChannelGetUnitLabel(channel),"events")
                || IOReportStateGetCount(channel)!=states) return 0;
            seen |= 1u<<k;
            for (int j=0;j<states;++j) {
                CFStringRef state=IOReportStateGetNameForIndex(channel,j);
                char text[64];
                int width=0, consumed=0;
                if (!state || !CFStringGetCString(state,text,sizeof(text),kCFStringEncodingUTF8)
                    || sscanf(text,"%dGB/s%n",&width,&consumed)!=1 || text[consumed]
                    || width!=(j+1)*(k<3?4:1)) return 0;
                int64_t value=IOReportStateGetResidency(channel,j);
                if (value<0) return 0;
                point->counters[k][j]=(uint64_t)value;
            }
        }
    }
    return seen==(1u<<sources)-1;
}

// A visible channel name does not imply that subscription is possible.
// Only probe its availability. A failed subscription is never treated
// as a counter returning zero.
static void probe(void) {
    CFMutableDictionaryRef group=IOReportCopyChannelsInGroup(
        CFSTR("AMC Stats"), CFSTR("Perf Counters"), 0,0,0);
    CFArrayRef array=group ? CFDictionaryGetValue(group,CFSTR("IOReportChannels")) : NULL;
    unsigned fields=0;
    for (CFIndex i=0;array && i<CFArrayGetCount(array);++i) {
        CFDictionaryRef channel=CFArrayGetValueAtIndex(array,i);
        CFStringRef name=IOReportChannelGetChannelName(channel);
        if (equal(IOReportChannelGetUnitLabel(channel),"B")) {
            if (equal(name,"DCS RD")) fields|=1;
            if (equal(name,"DCS WR")) fields|=2;
        }
    }
    CFMutableDictionaryRef used=NULL;
    Subscription s=group ? IOReportCreateSubscription(NULL,group,&used,0,NULL) : NULL;
    printf("{\"byte_names\":%u,\"subscribed\":%s,\"histograms\":[",fields,s&&used?"true":"false");
    for (unsigned k=0;k<sources;++k)
        printf("%s[\"%s\",%d,%d]",k?",":"",names[k],k<3?4:1,states);
    puts("]}");
}

int main(int argc,char **argv) {
    if (argc!=2) return 64;
    CFMutableDictionaryRef group=IOReportCopyChannelsInGroup(
        CFSTR("PMP"),CFSTR("DCS BW"),0,0,0);
    CFMutableDictionaryRef used=NULL;
    if (!group) return 81;
    Subscription s=IOReportCreateSubscription(NULL,group,&used,0,NULL);
    if (!s || !used) return 82;
    struct reading values[windows+1]={0};
    if (!snapshot(values,s,used)) return 83;
    if (!strcmp(argv[1],"--probe")) {
        if (!decode(values)) return 84;
        probe();
        return 0;
    }
    background(30000000);
    if (!snapshot(values+1,s,used)) return 83;
    pid_t child;
    int status=0;
    struct rusage ru={0};
    char *args[]={argv[1],NULL};
    uint64_t start=now();
    if (posix_spawn(&child,argv[1],NULL,NULL,args,environ)) return 71;
    pid_t result;
    do { result=wait4(child,&status,0,&ru); } while (result<0 && errno==EINTR);
    uint64_t end=now();
    if (!snapshot(values+2,s,used)) return 83;
    if (result!=child || !WIFEXITED(status) || WEXITSTATUS(status)) return 72;
    // The immediately following idle window requests the actual time
    // during which the complete application was running.
    background(end-start);
    if (!snapshot(values+3,s,used)) return 83;
    for (int i=0;i<=windows;++i) {
        if (!decode(&values[i])) return 84;
        CFRelease(values[i].sample);
    }
    fprintf(stderr,"{\"elapsed_ns\":%" PRIu64 ",\"major\":%ld,\"sample_ns\":[",end-start,ru.ru_majflt);
    for (int i=0;i<=windows;++i)
        fprintf(stderr,"%s[%" PRIu64 ",%" PRIu64 "]",i?",":"",
                values[i].begin-values[0].begin,values[i].end-values[0].begin);
    fputs("],\"events\":[",stderr);
    for (int i=0;i<windows;++i) {
        fputs(i?",[":"[",stderr);
        for (int k=0;k<sources;++k) {
            fputs(k?",[":"[",stderr);
            for (int j=0;j<states;++j) {
                uint64_t a=values[i].counters[k][j],b=values[i+1].counters[k][j];
                if (b<a) return 85;
                fprintf(stderr,"%s%" PRIu64,j?",":"",b-a);
            }
            fputs("]",stderr);
        }
        fputs("]",stderr);
    }
    fputs("]}\n",stderr);
    return 0;
}
