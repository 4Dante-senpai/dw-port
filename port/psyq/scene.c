/* Deterministic scene input and post-dispatch state observation. */
#define _GNU_SOURCE
#include "scene.h"
#include "clock.h"
#include "ps1mem.h"
#include "../backend/spu.h"
#include "../backend/xa.h"
#include "../backend/gpu.h"
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include "playtest.h"
#include "state.h"
#include "savestate.h"
#include "options.h"
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif
static FILE *resolved_output;
uint32_t port_options;
static unsigned resolved_mask;
static uint32_t resolved_options;
static int recording;
#ifndef __EMSCRIPTEN__
static FILE *audio_open(const char *path, const char *mode);
#endif
static void record_prepare(const PortCapture *config)
{
    const char *path = config->record_inputs ? config->record_inputs : config->resolved_inputs;
    recording = config->record_inputs != NULL;
    resolved_mask = 0; resolved_options = 0;
    if (path) {
#ifndef __EMSCRIPTEN__
        resolved_output = recording ? fopen(path, "w") : audio_open(path, "w");
#else
        resolved_output = fopen(path, "w");
#endif
        if (!resolved_output) { perror("scene: record inputs"); exit(2); }
    }
}
static void record_finish(void)
{
    if (resolved_output && fclose(resolved_output)) { perror("scene: close inputs"); exit(1); }
    resolved_output = NULL;
}
void port_scene_resolved_input(uint16_t mask)
{
    if (recording && !port_playtest_started()) return;
    if (resolved_output && (mask != resolved_mask || port_options != resolved_options)) {
        /* The game options go in a third column, only when they change. */
        char options[16] = "";
        if (port_options != resolved_options) snprintf(options, sizeof(options), " %x", (unsigned)port_options);
        resolved_options = port_options;
        if (fprintf(resolved_output, "%u %04x%s\n", recording ? port_playtest_vblank() : clock_vblanks(), mask, options) < 0 || fflush(resolved_output)) {
            perror("scene: resolved inputs"); exit(1);
        }
#ifdef __EMSCRIPTEN__
        if (recording) MAIN_THREAD_EM_ASM({
            Module.recordedInputs = (Module.recordedInputs || "") + $0 + ' ' + $1.toString(16).padStart(4, '0') + UTF8ToString($2) + '\n';
        }, port_playtest_vblank(), mask, options);
#endif
        resolved_mask = mask;
    }
}

#ifndef __EMSCRIPTEN__
#include <dlfcn.h>
#include <link.h>
#include <errno.h>
#include <limits.h>
#include <sys/stat.h>

extern void port_pad_latch(uint16_t buttons);
extern void port_pad_latch_always(uint16_t buttons);
static const PortCapture *config;
static FILE *input, *trace, *pcm_output;
static void raw_pcm(const int16_t *pcm, unsigned frames, void *arg);
void port_scene_audio_output_init(void)
{
    if (pcm_output) spu_set_output(raw_pcm, NULL);
}

static void raw_pcm(const int16_t *pcm, unsigned frames, void *arg)
{
    (void)arg;
    if (fwrite(pcm, 4, frames, pcm_output) != frames) { perror("scene: raw PCM"); exit(1); }
}
static int have_origin, have_mark, pending;
static uint32_t origin, mark, event_k, previous_k;
static FILE *timing;
static uint64_t origin_cycle, origin_costs[CLOCK_COST_COUNT];
static void timing_point(const char *event, const char *label)
{
    if (!timing || !have_origin) return;
    uint64_t totals[CLOCK_COST_COUNT];
    clock_cost_snapshot(totals);
    fprintf(timing, "{\"event\":\"%s\",\"label\":\"%s\",\"vblank\":%u,\"cycle\":%llu,\"costs\":{",
            event, label, clock_vblanks() - origin,
            (unsigned long long)(clock_now() - origin_cycle));
    for (unsigned i = 0; i < CLOCK_COST_COUNT; i++)
        fprintf(timing, "%s\"%s\":%llu", i ? "," : "", clock_cost_names[i],
                (unsigned long long)(totals[i] - origin_costs[i]));
    if (fputs("}}\n", timing) < 0 || fflush(timing)) { perror("scene: timing trace"); exit(1); }
}
static unsigned buttons, held, rand_index;
static int64_t event_options; /* -1: unchanged */
static int have_previous;
typedef struct { char name[128]; char type[8]; unsigned count, width; void *address; } Variable;
static Variable *variables;
static size_t variable_count;
typedef struct {
    char label[128];
    void *function;
    unsigned occurrence, hits, window, reached, start, after;
} Checkpoint;
static Checkpoint *checkpoints;
static size_t checkpoint_count, next_checkpoint;
static void *mark_function;
typedef struct { unsigned checkpoint, k, mask, applied; } Event;
static Event *events;
static size_t event_count;
static void snapshot(const char *label, unsigned relative);
static void fail(const char *message);
typedef struct {
    char start[128], finish[128], trace[1024], wav[1024];
    unsigned window, origin, stop_count;
    char anchor[32];
    uint64_t cycle;
    char stop_names[32][128];
    void *stops[32];
} AudioSegment;
static AudioSegment audio_segments[2];
static unsigned audio_count, audio_index;
static FILE *audio_trace, *audio_wav, *xa_wav;
static FILE *audio_open(const char *path, const char *mode)
{
    char resolved[PATH_MAX], root[PATH_MAX], parent[PATH_MAX];
    struct stat info;
    if (!lstat(path, &info) && S_ISLNK(info.st_mode)) fail("audio file must not be a symlink");
    if (!realpath(DW1_SOURCE_ROOT, root)) fail("cannot resolve repository root");
    if (!realpath(path, resolved)) {
        if (errno != ENOENT || path[0] != '/') fail("audio path must be absolute and outside repository sources");
        strcpy(parent, path); /* Declaration paths are limited to 1023 bytes. */
        char *slash = strrchr(parent, '/');
        if (!slash || !slash[1]) fail("invalid audio path");
        if (slash == parent) strcpy(parent, "/");
        else *slash = 0;
        if (!realpath(parent, resolved)) fail("cannot resolve audio directory");
    }
    size_t length = strlen(root);
    if (!strncmp(root, resolved, length) && (!resolved[length] || resolved[length] == '/')) {
        /* The owner permits persistent evidence in the ignored build tree.
         * Check the resolved path so aliases into sources remain forbidden. */
        const char *relative = resolved + length;
        if (strncmp(relative, "/build", 6) || (relative[6] && relative[6] != '/'))
            fail("audio evidence must be outside repository sources (build is allowed)");
    }
    return fopen(path, mode);
}
int port_scene_audio_complete(void) { return audio_count && audio_index == audio_count; }
static FILE *movie_trace;
static char movie_directory[1024];
static unsigned movie_frames, movie_origin;
static uint64_t movie_xa_cycle;
void port_scene_movie_timing(const char *event, unsigned value)
{
    if (movie_trace && getenv("DW1_MOVIE_TIMING_TRACE"))
        fprintf(stderr, "movie-timing %s %llu %u %u %u\n", event,
                (unsigned long long)clock_now(), clock_vblanks()-movie_origin,
                movie_frames, value);
}
static void movie_function_timing(void *function, const char *event)
{
    if (!movie_trace || !getenv("DW1_MOVIE_TIMING_TRACE")) return;
    const char *names[] = {"MOV_decodeFrame", "MOV_waitForFlip", "MOV_onSliceDecoded"};
    for (unsigned i=0; i<sizeof(names)/sizeof(names[0]); i++)
        if (function==dlsym(RTLD_DEFAULT,names[i])) {
            char name[80]; snprintf(name,sizeof(name),"%s:%s",names[i],event);
            port_scene_movie_timing(name,0);
        }
}

/* Observation only: the last sample of a sector is delivered at this CD event. */
void port_scene_movie_xa(void)
{
    if (movie_trace) movie_xa_cycle = clock_now();
}
void port_scene_movie_display(int x, int y, int width, int height)
{
    if (!movie_trace) return;
    if (width != 320 || height != 240) fail("unexpected movie display dimensions");
    char path[1200];
    snprintf(path,sizeof(path),"%s/frame-%04u.ppm",movie_directory,++movie_frames);
    FILE *file=audio_open(path,"wb");
    if (!file) fail("cannot open movie frame");
    fprintf(file,"P6\n%d %d\n255\n",width,height);
    const uint8_t *vram=(const uint8_t *)gpu_vram();
    for(int row=0;row<height;row++) {
        const uint8_t *src=vram+((y+row)&511)*2048;
        for(int col=0;col<width*3;col++)
            if(fputc(src[(x*2+col)&2047],file)==EOF) fail("cannot write movie frame");
    }
    if(fclose(file)) fail("cannot close movie frame");
    fprintf(movie_trace,"{\"event\":\"frame\",\"index\":%u,\"cycle\":%llu,\"vblank\":%u}\n",
            movie_frames,(unsigned long long)clock_now(),clock_vblanks()-movie_origin);
}

static void audio_end(const char *reason)
{
    AudioSegment *segment = &audio_segments[audio_index];
    if (spu_capture_origin(&segment->cycle, &segment->origin)) fail("missing new note-on audio anchor");
    int failed = fprintf(audio_trace, "# end %llu %s\n",
                         (unsigned long long)((clock_now() - segment->cycle) / 768), reason) < 0;
    failed |= spu_capture_end();
    if (xa_wav) { XaDec_CaptureEnd(); failed |= fclose(xa_wav)!=0; xa_wav=NULL; }
    failed |= fclose(audio_trace) != 0;
    failed |= fclose(audio_wav) != 0;
    audio_trace = audio_wav = NULL;
    if (failed) fail("cannot finalize audio segment");
    audio_index++;
}
static void audio_enter(const char *label)
{
    if (audio_index >= audio_count) return;
    AudioSegment *segment = &audio_segments[audio_index];
    if (audio_trace && !strcmp(label, segment->finish)) {
        audio_end("checkpoint");
        if (audio_index >= audio_count) return;
        segment = &audio_segments[audio_index];
    }
    if (!audio_trace && !strcmp(label, segment->start)) {
        audio_trace = audio_open(segment->trace, "w");
        audio_wav = audio_open(segment->wav, "w+b");
        if (!audio_trace || !audio_wav || spu_capture_begin(audio_trace, audio_wav))
            fail("cannot open audio segment");
        const char *xa_path=getenv("DW1_XA_WAV");
        if (xa_path) {
            if (strlen(xa_path)>=1024) fail("XA path too long");
            xa_wav=audio_open(xa_path,"w+b");
            if (!xa_wav) fail("cannot open XA capture");
            XaDec_CaptureBegin(xa_wav);
        }
        segment->origin = clock_vblanks();
        segment->cycle = clock_now();
        if (!strcmp(segment->anchor, "note_on")) spu_capture_note_anchor();
    }
}
int port_scene_complete(void)
{
    if (!checkpoint_count || next_checkpoint != checkpoint_count) return 0;
    for (size_t i = 0; i < checkpoint_count; i++)
        if (clock_vblanks() - checkpoints[i].start < checkpoints[i].window) return 0;
    return 1;
}
void port_scene_enter(void *function)
{
    if (!checkpoint_count) return;
    if (audio_trace) {
        AudioSegment *segment = &audio_segments[audio_index];
        for (unsigned i = 0; i < segment->stop_count; i++) if (function == segment->stops[i]) {
            char reason[160];
            snprintf(reason, sizeof(reason), "event:%s", segment->stop_names[i]);
            audio_end(reason);
            break;
        }
    }
    if (!have_mark && function == mark_function) port_scene_mark(config->mark);
    if (!have_mark) return;
    for (size_t i = 0; i < checkpoint_count; i++) {
        Checkpoint *cp = &checkpoints[i];
        if (cp->after && !checkpoints[cp->after - 1].reached) continue;
        if (cp->function != function || ++cp->hits != cp->occurrence) continue;
        if (i != next_checkpoint) {
            fprintf(stderr, "scene: checkpoint out of order: %s\n", cp->label);
            exit(1);
        }
        cp->reached = 1;
        cp->start = clock_vblanks();
        next_checkpoint++;
        timing_point("checkpoint", cp->label);
        audio_enter(cp->label);
        if (trace) snapshot(cp->label, 0);
    }
}
/* Optional calibration observation; never advances the virtual clock. */
static void cpu_function_probe(void *function, const char *event)
{
    const char *names = getenv("DW1_CPU_PROBE");
    Dl_info symbol;
    if (names && dladdr(function, &symbol) && symbol.dli_sname &&
        strstr(names, symbol.dli_sname))
    {
        fprintf(stderr, "cpu-function %s %s %llu %u", symbol.dli_sname, event,
                (unsigned long long)clock_now(), clock_vblanks());
        const char *vars[] = {"SCRIPT_STATE_2", "POLLED_INPUT", "INPUT_PENDING_MASK", "MAIN_D_80135028", "NAMING_SELECTOR", "CURRENT_MENU", "TARGET_MENU", "MAIN_MENU_TICKS", "CONNECTED_CARDS", "NEW_CARDS", "MEMORY_CARD_ERROR"};
        for(unsigned i=0;i<11;i++) { const unsigned short *v=dlsym(RTLD_DEFAULT,vars[i]); fprintf(stderr," %u",v?*v:0); }
        fputc('\n',stderr);
    }
}
void __cyg_profile_func_enter(void *function, void *caller)
{
    (void)caller;
    clock_game_function_enter(function);
    movie_function_timing(function,"enter");
    cpu_function_probe(function, "enter");
    if (getenv("DW1_MOVIE_CAPTURE") && function==dlsym(RTLD_DEFAULT,"MOV_playMovie")) {
        const char *directory=getenv("DW1_MOVIE_CAPTURE");
        if(strlen(directory)>=sizeof(movie_directory)) fail("movie output path too long");
        strcpy(movie_directory,directory);
        char path[1200]; snprintf(path,sizeof(path),"%s/movie.jsonl",directory);
        movie_trace=audio_open(path,"w"); if(!movie_trace) fail("cannot open movie trace");
        movie_frames=0; movie_xa_cycle=0; movie_origin=clock_vblanks();
        fprintf(movie_trace,"{\"event\":\"start\",\"cycle\":%llu}\n",(unsigned long long)clock_now());
    }
    port_scene_enter(function);
}
void __cyg_profile_func_exit(void *function, void *caller)
{
    (void)caller;
    clock_game_function_exit(function);
    movie_function_timing(function,"exit");
    cpu_function_probe(function, "exit");
    if (movie_trace && function==dlsym(RTLD_DEFAULT,"MOV_playMovie")) {
        const int *completed=dlsym(RTLD_DEFAULT,"MOVIE_COMPLETED");
        fprintf(movie_trace,"{\"event\":\"end\",\"cycle\":%llu,\"vblank\":%u,\"return\":%d,\"xa_cycle\":%llu}\n",
            (unsigned long long)clock_now(),clock_vblanks()-movie_origin,
            completed && *completed==1,(unsigned long long)movie_xa_cycle);
        if(fclose(movie_trace)) fail("cannot close movie trace");
        movie_trace=NULL;
    }
    if (audio_trace && audio_index<audio_count) {
        AudioSegment *segment=&audio_segments[audio_index];
        if (!strcmp(segment->start,segment->finish) && function==dlsym(RTLD_DEFAULT,segment->start))
            audio_end("return");
    }
}
static void fail(const char *message)
{
    fprintf(stderr, "scene: %s\n", message);
    exit(1);
}
static unsigned checkpoint_number(const char *text, int base)
{
    char *end;
    errno = 0;
    unsigned long value = strtoul(text, &end, base);
    if (errno || !text[0] || text[0] == '-' || text[0] == '+' || *end || value > UINT32_MAX)
        fail("invalid checkpoint number");
    return (unsigned)value;
}
static void input_fail(const char *message) { fprintf(stderr, "scene: %s\n", message); exit(2); }
static void read_event(void)
{
    char line[256], frame[64], mask[64], options[64], extra, *end;
    pending = 0;
    if (!input || !fgets(line, sizeof(line), input)) {
        if (input && ferror(input)) fail("cannot read inputs");
        return;
    }
    int fields = sscanf(line, "%63s %63s %63s %c", frame, mask, options, &extra);
    if (fields != 2 && fields != 3) input_fail("invalid inputs (expected increasing VBlank and hex mask)");
    event_options = -1;
    if (fields == 3) {
        event_options = strtoll(options, &end, 16);
        if (*end || event_options < 0 || event_options > PORT_OPTIONS_ALL) input_fail("unknown game options in the inputs");
    }
    errno = 0;
    unsigned long value = strtoul(frame, &end, 10);
    if (errno || frame[0] < '0' || frame[0] > '9' || *end || value > UINT32_MAX)
        input_fail("invalid input VBlank");
    event_k = (uint32_t)value;
    errno = 0;
    value = strtoul(mask, &end, 16);
    if (errno || mask[0] == '-' || mask[0] == '+' || *end || value > 65535 ||
        (have_previous && event_k <= previous_k)) input_fail("invalid inputs (expected increasing VBlank and hex mask)");
    buttons = (unsigned)value;
    previous_k = event_k;
    have_previous = pending = 1;
}
/* Live channel (--state-fd / --input-fd): one state record per VBlank and, in lockstep, one
 * "<mask> <hold>" reply when the record says want=1. Runs once per k although latch may repeat. */
static FILE *state_out, *reply_in;
static int channel_dead, have_channel_k;
static uint32_t channel_k, next_want;
static void channel_close(uint32_t k)
{
    channel_dead = 1;
    fprintf(stderr, "port: input channel closed at VBlank %u\n", k);
    port_request_stop();
}
static void channel_step(void)
{
    if (channel_dead || !port_playtest_started()) return;
    uint32_t k = port_playtest_vblank();
    if (have_channel_k && k == channel_k) return;
    have_channel_k = 1; channel_k = k;
    int want = reply_in && k >= next_want;
    port_state_record(state_out, k, want);
    if (fflush(state_out)) { channel_close(k); return; }
    if (!want) return;
    char line[256], mask[64], hold[64], extra, *end;
    if (!fgets(line, sizeof(line), reply_in)) {
        if (ferror(reply_in)) fail("cannot read input channel");
        channel_close(k);
        return;
    }
    if (sscanf(line, "%63s %63s %c", mask, hold, &extra) != 2 || strlen(mask) > 4 ||
        mask[strspn(mask, "0123456789abcdefABCDEF")] || strlen(hold) > 7 ||
        hold[strspn(hold, "0123456789")])
        input_fail("invalid input channel reply");
    unsigned long count = strtoul(hold, &end, 10);
    if (count < 1 || count > 1000000) input_fail("invalid input channel reply");
    held = (unsigned)strtoul(mask, &end, 16);
    next_want = k + (uint32_t)count;
}
static void latch(void)
{
    if (!config) return;
    if (state_out) {
        channel_step();
        /* Like --inputs-from frame0: no latch before frame 0, so the pad state matches a replay. */
        if (reply_in) { if (port_playtest_started()) port_pad_latch_always((uint16_t)held); return; }
    }
    if (checkpoint_count) {
        for (size_t i = 0; i < event_count; i++) {
            Event *event = &events[i];
            Checkpoint *cp = &checkpoints[event->checkpoint];
            if (!event->applied && cp->reached && clock_vblanks() - cp->start >= event->k) {
                held = event->mask;
                event->applied = 1;
                if (getenv("DW1_INPUT_TIMING"))
                    fprintf(stderr,"input %u %s %u %u\n",clock_vblanks()-origin,cp->label,event->k,held);
            }
        }
        port_pad_latch((uint16_t)held);
        return;
    }
    if (!input) return;
    int from_mark = config->inputs_from && !strcmp(config->inputs_from, "mark");
    if (!(from_mark ? have_mark : have_origin)) return;
    uint32_t k = clock_vblanks() - (from_mark ? mark : origin);
    while (pending && event_k <= k) {
        held = buttons;
        if (event_options >= 0) port_options = (uint32_t)event_options;
        read_event();
    }
    /* From a mark, the scenes compared with the reference emulator; from frame 0, recordings of play. */
    if (from_mark) port_pad_latch((uint16_t)held);
    else port_pad_latch_always((uint16_t)held);
}
void port_scene_prepare(const PortCapture *value)
{
    const char *timing_path = getenv("DW1_TIMING_TRACE");
    if (timing_path) {
        timing = fopen(timing_path, "w");
        if (!timing) fail("cannot open timing trace");
    }
    config = value;
    if (config->state_fd >= 0) {
        signal(SIGPIPE, SIG_IGN);
        state_out = fdopen(config->state_fd, "w");
        reply_in = config->input_fd >= 0 ? fdopen(config->input_fd, "r") : NULL;
        if (!state_out || (config->input_fd >= 0 && !reply_in)) input_fail("cannot open channel descriptors");
        port_state_header(state_out);
        if (fflush(state_out)) channel_close(0);
    }
    if (config->audio_pcm) {
        pcm_output = audio_open(config->audio_pcm, "wb");
        if (!pcm_output) fail("cannot open raw PCM output");
    }
    record_prepare(config);
    if (config->audio_segments) {
        FILE *file = fopen(config->audio_segments, "r");
        if (!file) fail("cannot open audio segment declarations");
        char line[7000], extra;
        while (fgets(line, sizeof(line), file)) {
            if (audio_count == 2) fail("too many audio segments");
            AudioSegment *segment = &audio_segments[audio_count++];
            char stop_list[4096] = "-";
            int fields = sscanf(line, "%127s %127s %u %1023s %1023s %4095s %31s %c", segment->start,
                       segment->finish, &segment->window, segment->trace, segment->wav, stop_list, segment->anchor, &extra);
            if (fields < 5 || fields > 7 ||
                (fields == 7 && strcmp(segment->anchor, "-") && strcmp(segment->anchor, "note_on")) ||
                (!strcmp(segment->anchor, "note_on") && !strcmp(stop_list, "-")) ||
                ((!strcmp(segment->finish, "-") && !strcmp(stop_list, "-") ? 1 : 0) != (segment->window > 0)) ||
                (strcmp(stop_list, "-") && (segment->window || strcmp(segment->finish, "-"))))
                fail("invalid audio segment declaration");
            if (strcmp(stop_list, "-")) {
                char *save;
                for (char *name = strtok_r(stop_list, ",", &save); name; name = strtok_r(NULL, ",", &save)) {
                    unsigned n = segment->stop_count++;
                    if (n == 32 || strlen(name) >= 128) fail("too many/invalid audio stop symbols");
                    strcpy(segment->stop_names[n], name);
                    segment->stops[n] = dlsym(RTLD_DEFAULT, name);
                    if (!segment->stops[n]) fail("missing audio stop symbol");
                }
            }
        }
        if (ferror(file) || fclose(file) || (audio_count < 1 || audio_count > 2)) fail("expected one or two audio segments");
    }
    if (config->mark) {
        mark_function = dlsym(RTLD_DEFAULT, config->mark);
        if (!mark_function) {
            fprintf(stderr, "missing native mark symbol: %s\n", config->mark);
            exit(1);
        }
    }
    if (config->checkpoints) {
        FILE *file = fopen(config->checkpoints, "r");
        if (!file) fail("cannot open checkpoints");
        char line[512], name[128], window_text[64], after[128], extra;
        while (fgets(line, sizeof(line), file)) {
            strcpy(after, "-");
            int fields = sscanf(line, "%127s %63s %127s %c", name, window_text, after, &extra);
            if (fields < 2 || fields > 3) fail("invalid checkpoint declaration");
            Checkpoint cp = {.occurrence = 1, .window = checkpoint_number(window_text, 10)};
            if (strcmp(after, "-")) {
                for (size_t i = 0; i < checkpoint_count; i++)
                    if (!strcmp(checkpoints[i].label, after)) cp.after = i + 1;
                if (!cp.after) fail("unknown checkpoint predecessor");
            }
            for (size_t i = 0; i < checkpoint_count; i++)
                if (!strcmp(checkpoints[i].label, name)) fail("duplicate checkpoint");
            strcpy(cp.label, name);
            char *suffix = strchr(name, '#');
            if (suffix) {
                unsigned n = checkpoint_number(suffix + 1, 10);
                if (!n) fail("invalid checkpoint occurrence");
                cp.occurrence = (unsigned)n;
                *suffix = 0;
            }
            cp.function = dlsym(RTLD_DEFAULT, name);
            if (!cp.function) {
                fprintf(stderr, "scene: missing native checkpoint symbol: %s\n", name);
                exit(1);
            }
            Checkpoint *next = realloc(checkpoints, (checkpoint_count + 1) * sizeof(*checkpoints));
            if (!next) fail("cannot allocate checkpoints");
            checkpoints = next;
            checkpoints[checkpoint_count++] = cp;
        }
        if (ferror(file) || fclose(file) || !checkpoint_count) fail("cannot read checkpoints");
    }
    if (config->inputs && checkpoint_count) {
        FILE *file = fopen(config->inputs, "r");
        if (!file) fail("cannot open inputs");
        char line[256], label[128], k_text[64], mask_text[64], extra;
        while (fgets(line, sizeof(line), file)) {
            if (sscanf(line, "%127s %63s %63s %c", label, k_text, mask_text, &extra) != 3)
                fail("invalid checkpoint input");
            unsigned k = checkpoint_number(k_text, 10), mask = checkpoint_number(mask_text, 16);
            if (mask > 65535) fail("invalid checkpoint input mask");
            size_t i;
            for (i = 0; i < checkpoint_count; i++) if (!strcmp(label, checkpoints[i].label)) break;
            if (i == checkpoint_count) fail("unknown input checkpoint");
            if (event_count && (i < events[event_count - 1].checkpoint ||
                (i == events[event_count - 1].checkpoint && k <= events[event_count - 1].k)))
                fail("checkpoint inputs must increase");
            Event *next = realloc(events, (event_count + 1) * sizeof(*events));
            if (!next) fail("cannot allocate inputs");
            events = next;
            events[event_count++] = (Event){.checkpoint = i, .k = k, .mask = mask};
        }
        if (ferror(file) || fclose(file)) fail("cannot read inputs");
    } else if (config->inputs) {
        input = fopen(config->inputs, "r");
        if (!input) fail("cannot open inputs");
        do { read_event(); } while (pending);
        rewind(input); have_previous = 0; read_event();
    }
    if (!config->state_vars) return;
    FILE *file = fopen(config->state_vars, "r");
    if (!file) fail("cannot open state vars");
    char line[512];
    while (fgets(line, sizeof(line), file)) {
        char *comment = strchr(line, '#');
        if (comment) *comment = 0;
        Variable var = { .count = 1 };
        char spec[128], extra;
        int fields = sscanf(line, "%127s %127s %c", var.name, spec, &extra);
        if (fields == EOF) continue;
        if (fields != 2) fail("invalid state variable declaration");
        char *bracket = strchr(spec, '[');
        if (bracket) {
            char *end;
            errno = 0;
            unsigned long count = strtoul(bracket + 1, &end, 10);
            if (errno || bracket[1] < '0' || bracket[1] > '9' || !count || count > PS1_RAM_SIZE ||
                strcmp(end, "]")) fail("invalid state variable count");
            var.count = (unsigned)count;
            *bracket = 0;
        }
        if (!strcmp(spec, "ptr") || !strcmp(spec, "u32") || !strcmp(spec, "s32")) var.width = 4;
        else if (!strcmp(spec, "u16") || !strcmp(spec, "s16")) var.width = 2;
        else if (!strcmp(spec, "u8") || !strcmp(spec, "s8")) var.width = 1;
        else fail("invalid state variable type");
        strcpy(var.type, spec);
        char base[128];
        strcpy(base, var.name);
        char *plus = strchr(base, '+');
        unsigned long offset = 0;
        if (plus) {
            *plus++ = 0;
            char *end;
            errno = 0;
            offset = strtoul(plus, &end, 10);
            if (errno || !*plus || *end || offset > PS1_RAM_SIZE) fail("invalid state variable offset");
        }
        var.address = dlsym(RTLD_DEFAULT, base);
        if (!var.address) {
            fprintf(stderr, "scene: missing native symbol: %s\n", var.name);
            exit(1);
        }
        Dl_info info;
        const ElfW(Sym) *symbol;
        if (!dladdr1(var.address, &info, (void **)&symbol, RTLD_DL_SYMENT) ||
            !symbol || offset + var.width * var.count > symbol->st_size)
            fail("state variable exceeds native symbol");
        var.address = (uint8_t *)var.address + offset;
        Variable *next = realloc(variables, (variable_count + 1) * sizeof(*variables));
        if (!next) fail("cannot allocate state vars");
        variables = next;
        variables[variable_count++] = var;
    }
    if (ferror(file) || fclose(file)) fail("cannot read state vars");
    if (!variable_count) fail("empty state vars");
    trace = fopen(config->state_trace, "w");
    if (!trace) fail("cannot open state trace");
}
void port_scene_origin(void)
{
    if (!have_origin) {
        have_origin = 1; origin = clock_vblanks(); origin_cycle = clock_now();
        clock_cost_snapshot(origin_costs);
        timing_point("frame0", "frame0");
        latch();
    }
}
/* Inputs are read again from the start of their file: latch() catches up with the restored VBlank. */
void port_scene_state(PortStateVisit visit)
{
    visit(&have_origin, sizeof(have_origin)); visit(&origin, sizeof(origin));
    visit(&origin_cycle, sizeof(origin_cycle)); visit(&resolved_mask, sizeof(resolved_mask));
    visit(&resolved_options, sizeof(resolved_options)); visit(&port_options, sizeof(port_options));
}
void port_scene_start(void)
{
    if (!have_mark) {
        have_mark = 1; mark = clock_vblanks(); rand_index = 0;
        timing_point("mark", config->mark);
    }
}
static void pointer_value(uint32_t value)
{
    uintptr_t p = value;
    if (!value) { fputs("0", trace); return; }
    if (p >= (uintptr_t)Ps1_Ram && p - (uintptr_t)Ps1_Ram < PS1_RAM_SIZE) {
        fprintf(trace, "0x%08x", 0x80000000u | (unsigned)(p - (uintptr_t)Ps1_Ram));
        return;
    }
    Dl_info info;
    const ElfW(Sym) *symbol;
    if (dladdr1((void *)p, &info, (void **)&symbol, RTLD_DL_SYMENT) && info.dli_sname &&
        symbol && p - (uintptr_t)info.dli_saddr < symbol->st_size) {
        fprintf(trace, "%s+%u", info.dli_sname, (unsigned)(p - (uintptr_t)info.dli_saddr));
        return;
    }
    fail("unresolved native pointer");
}
void port_rand_trace(int value)
{
    if (trace && have_mark && !port_scene_complete())
        if (fprintf(trace, "%u rand %u %d\n", clock_vblanks() - mark, rand_index++, value) < 0 || fflush(trace))
            fail("cannot write rand trace");
}
static void snapshot(const char *label, unsigned relative)
{
    uint32_t k = clock_vblanks() - mark;
    for (size_t i = 0; i < variable_count; i++) {
        Variable *var = &variables[i];
        for (unsigned j = 0; j < var->count; j++) {
            uint32_t value = 0;
            memcpy(&value, (char *)var->address + j * var->width, var->width);
            if (label) fprintf(trace, "%s %u %u state %s[%u] ", label, relative, k, var->name, j);
            else fprintf(trace, "%u state %s[%u] ", k, var->name, j);
            if (!strcmp(var->type, "ptr")) pointer_value(value);
            else if (var->type[0] == 's') {
                int32_t signed_value = var->width == 1 ? (int8_t)value : var->width == 2 ? (int16_t)value : (int32_t)value;
                fprintf(trace, "%d", signed_value);
            } else fprintf(trace, "%u", value);
            fputc('\n', trace);
        }
    }
    if (fflush(trace)) fail("cannot write state trace");
}
void port_scene_tick(void)
{
    if (have_origin && clock_vblanks() - origin <= 8) timing_point("vblank", "vblank");
    latch();
    if (audio_trace && audio_segments[audio_index].window &&
        clock_vblanks() - audio_segments[audio_index].origin >= audio_segments[audio_index].window)
        audio_end("vblanks");
    if (!trace || !have_mark) return;
    if (!checkpoint_count) { snapshot(NULL, 0); return; }
    for (size_t i = 0; i < checkpoint_count; i++) {
        Checkpoint *cp = &checkpoints[i];
        unsigned k = clock_vblanks() - cp->start;
        if (cp->reached && k && k <= cp->window) snapshot(cp->label, k);
    }
}
void port_scene_finish(void)
{
    if (pcm_output && fclose(pcm_output)) fail("cannot close raw PCM");
    pcm_output = NULL;
    record_finish();
    printf("port: final absolute VBlank %u\n", clock_vblanks());
    if (timing && fclose(timing)) fail("cannot close timing trace");
    timing = NULL;
    if (trace && fclose(trace)) fail("cannot close state trace");
    trace = NULL;
}
#else
/* -finstrument-functions asks for the caller on every game call and nothing reads it. Emscripten's own version takes
 * it from a JavaScript stack trace: 77 % of the game thread in some battles (triage row 48). */
void *emscripten_return_address(int level);
void *emscripten_return_address(int level) { (void)level; return NULL; }
extern void runMainMenu(void);
extern int32_t MOV_playMovie(int32_t movie_id);
void __cyg_profile_func_enter(void *function, void *caller)
{
    (void)caller;
    clock_game_function_enter(function);
    /* The web tests' signal that the title ended: src/ has no mark at the menu. */
    if (function == (void *)runMainMenu) port_scene_mark("runMainMenu");
    if (function == (void *)MOV_playMovie) port_scene_mark("MOV_playMovie");
}
void __cyg_profile_func_exit(void *function, void *caller)
{ (void)caller; clock_game_function_exit(function); }
void port_scene_audio_output_init(void) {}

void port_scene_prepare(const PortCapture *config) { record_prepare(config); }
void port_scene_origin(void) {}
void port_scene_start(void) {}
void port_scene_state(PortStateVisit visit)
{
    visit(&resolved_mask, sizeof(resolved_mask));
    visit(&resolved_options, sizeof(resolved_options)); visit(&port_options, sizeof(port_options));
}
void port_scene_tick(void) {}
void port_scene_finish(void) { record_finish(); }
int port_scene_complete(void) { return 0; }
int port_scene_audio_complete(void) { return 0; }
void port_scene_enter(void *function) { (void)function; }
void port_scene_movie_timing(const char *event, unsigned value) { (void)event; (void)value; }
#endif
