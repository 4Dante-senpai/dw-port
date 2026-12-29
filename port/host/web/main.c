/* Development web host. Storage belongs exclusively to the I/O worker. */
#include "../../psyq/libpress.h"
#include "../../psyq/sound_tables.h"
#include <stdlib.h>
#include <stdio.h>
#include <pthread.h>
#include <emscripten.h>
#include "io_mailbox.h"
#include "audio.h"
#include "card.h"
#include "input.h"
#include <errno.h>
#include "../../backend/cdrom.h"
#include "../../backend/gpu_gl/gpu_gl.h"
#include "../../psyq/libgte.h"
#include "../pack/pack.h"
#include <string.h>
#include "../../psyq/crt.h"
int plat_pattern;
int plat_validation;
_Atomic int plat_renderer_scale, plat_renderer_smooth, plat_renderer_wide;
int plat_renderer_check;
static const char *pack_path;
static int io_test;
static unsigned card_test;
static int io_guard_test;
/* Synchronously record each guard hit on the main thread before throwing. */
EMSCRIPTEN_KEEPALIVE void web_storage_guard_hit(void)
{
    MAIN_THREAD_EM_ASM({
        Module.storageAccesses++;
        Module.storageAccessThreads.push($0);
    }, (uintptr_t)pthread_self());
}
static void *reader(void *arg)
{
    unsigned id = (uintptr_t)arg;
    if (io_guard_test && !EM_ASM_INT({
        try { void navigator.storage; } catch (error) { return 1; }
        return 0;
    })) return (void *)1;
    Pack *p;
    char error[256];
    p = pack_open("dw1/us.pack", NULL, error, sizeof(error));
    if (!p) return (void *)1;
    const PackEntry *entry = pack_find_path(p, "\\SLUS_010.32;1");
    unsigned char bytes[113];
    for (unsigned j = 0; j < 20; j++) {
        unsigned off = (id * 1173 + j * 419) % 4800;
        if (!entry || pack_read(p, entry, off, bytes, sizeof(bytes))) return (void *)1;
        for (unsigned k = 0; k < sizeof(bytes); k++) {
            unsigned pos = off + k;
            if (bytes[k] != (unsigned char)((22 + pos / 2048) * 31 +
                                          (24 + pos % 2048) * 7)) {
                fprintf(stderr, "io: different bytes at offset %u\n", pos);
                return (void *)1;
            }
        }
    }
    if (pack_read(p, entry, entry->size, bytes, 1) != -1 ||
        io_read(io_size(), bytes, 1) != -1 ||
        io_read(UINT64_MAX, bytes, 1) != -1) return (void *)1;
    pack_close(p);
    return NULL;
}
int web_prepare(void)
{
    if (card_test) web_card_test(card_test);
    if (io_test) {
        pthread_t threads[4];
        for (unsigned i = 0; i < 4; i++)
            if (pthread_create(&threads[i], NULL, reader, (void *)(uintptr_t)i)) web_finish(1);
        int failed = 0;
        for (unsigned i = 0; i < 4; i++) {
            void *result;
            pthread_join(threads[i], &result);
            failed |= result != NULL;
        }
        MAIN_THREAD_EM_ASM({
            const box = new Uint32Array(HEAPU8.buffer, $0, 10);
            Module.ioResult = ({failed: $1, waits: box[8], requests: box[9]});
        }, io_mailbox_address(), failed);
        web_finish(failed);
    }
    if (pack_path) {
        char error[1024];
        if (cdrom_open(pack_path, DW1_MANIFEST_SHA256, error, sizeof(error)) ||
            libgte_load_tables(error, sizeof(error)) || libpress_load_tables(error, sizeof(error)) || sound_load_tables(error, sizeof(error))) {
            MAIN_THREAD_EM_ASM({Module.printErr(UTF8ToString($0));}, error);
            return -1;
        }
    }
    return 0;
}
int main(int argc, char **argv)
{
    long frames = 1;
    PortCapture config = {.state_fd = -1, .input_fd = -1};
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--pack") && i + 1 < argc) pack_path = argv[++i];
        else if (!strcmp(argv[i], "--io-test")) io_test = 1;
        else if (!strcmp(argv[i], "--io-guard-test")) io_test = io_guard_test = 1;
        else if (!strcmp(argv[i], "--capture-mark") && i + 1 < argc) config.mark = argv[++i];
        else if (!strcmp(argv[i], "--capture-vblank") && i + 1 < argc) config.vblank = strtoul(argv[++i], NULL, 10);
        else if (!strcmp(argv[i], "--digest-sparse")) config.digest_sparse = 1;
        else if (!strcmp(argv[i], "--pattern")) plat_pattern = 1;
        else if (!strcmp(argv[i], "--renderer-gl") && i + 1 < argc) {
            plat_renderer_scale = atoi(argv[++i]);
            if (plat_renderer_scale < 1 || plat_renderer_scale > GPU_GL_SCALES) return 2;
        }
        else if (!strcmp(argv[i], "--renderer-wide")) plat_renderer_wide = 1;
        else if (!strcmp(argv[i], "--renderer-smooth")) plat_renderer_smooth = 1;
        else if (!strcmp(argv[i], "--renderer-check")) plat_renderer_check = 1;
        else if (!strcmp(argv[i], "--card-test") && i + 1 < argc) {
            char *end;
            const char *value = argv[++i];
            unsigned long n = strtoul(value, &end, 10);
            if (*value < '0' || *value > '9' || *end || !n || n > 100000) return 2;
            card_test = n;
        }
        else if (!strcmp(argv[i], "--audio-ramp")) web_audio_ramp(1);
        else if (!strcmp(argv[i], "--replay") && i + 1 < argc) {
            if (web_input_replay(argv[++i])) return 2;
            web_audio_replay(1);
        }
        else if (!strcmp(argv[i], "--replay-absolute")) web_input_replay_absolute();
        else if (!strcmp(argv[i], "--state-ranges") && i + 1 < argc) config.state.ranges = argv[++i];
        else if (!strcmp(argv[i], "--digest") && i + 1 < argc) config.digest = argv[++i];
        else if (!strcmp(argv[i], "--record-inputs") && i + 1 < argc) config.record_inputs = argv[++i];
        else if (!strcmp(argv[i], "--digest-every") && i + 1 < argc) {
            char *end; const char *value = argv[++i]; errno = 0;
            config.digest_every = strtoul(value, &end, 10);
            if (errno || *value < '0' || *value > '9' || *end || !config.digest_every || config.digest_every > UINT32_MAX) return 2;
        }
        else if (!strcmp(argv[i], "--vblanks") && i + 1 < argc) {
            char *end;
            const char *value = argv[++i];
            errno = 0;
            config.vblank_limit = strtoul(value, &end, 10);
            if (errno || *value < '0' || *value > '9' || *end ||
                !config.vblank_limit || config.vblank_limit > UINT32_MAX) return 2;
        }
        else if (!strcmp(argv[i], "--validate")) plat_validation = 1;
        else if (!strcmp(argv[i], "--frames") && i + 1 < argc) {
            char *end;
            frames = strtol(argv[++i], &end, 10);
            if (end == argv[i] || *end || frames < 0) return 2;
        } else return 2;
    }
    config.capture = config.mark ? "capture.ppm" : NULL;
    return port_run_game(frames, 0, &config);
}
