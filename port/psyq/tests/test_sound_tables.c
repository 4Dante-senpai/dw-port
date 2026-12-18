/* Synthetic loader errors, atomic cleanup and table API validation. */
#include "../sound_tables.h"
#include "../../backend/cdrom.h"
#include "../port.h"
#include <stdio.h>
#include <stdlib.h>
#include <signal.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>
#define CHECK(c) do { if (!(c)) { fprintf(stderr, "%d: %s\n", __LINE__, #c); exit(1); } } while (0)
int main(void)
{
    const char *names[] = {"_spu_rev_startaddr", "_spu_rev_param", "_svm_ptable", "collision_grace"};
    char error[256];
    size_t size = 1;
    CHECK(sound_table("unknown", &size) == NULL && size == 0);
    CHECK(sound_set_table("unknown", error, sizeof(error)) == -1);
    for (unsigned pass = 0; pass < 2; pass++) {
        for (unsigned i = 0; i < 4; i++) {
            CHECK(sound_table(names[i], &size) != NULL);
            unsigned char *data = malloc(size);
            CHECK(data != NULL);
            memset(data, 0xa5, size);
            CHECK(sound_set_table(names[i], NULL, size) == -1);
            CHECK(sound_set_table(names[i], data, size - 1) == -1);
            CHECK(sound_set_table(names[i], data, size) == 0);
            free(data);
        }
        if (pass) CHECK(cdrom_open("pack_t1.pack", NULL, error, sizeof(error)) == 0);
        else cdrom_close();
        CHECK(sound_load_tables(error, sizeof(error)) == -1);
        CHECK(strstr(error, "missing or short") != NULL);
        for (unsigned i = 0; i < 4; i++) {
            const unsigned char *data = sound_table(names[i], &size);
            for (size_t j = 0; j < size; j++) CHECK(data[j] == 0);
        }
    }
    {   /* collisionGrace window: rows -8..15, 4 little-endian int16 each */
        unsigned char win[192];
        for (unsigned i = 0; i < sizeof(win); i++) win[i] = (unsigned char)(i * 7 + 1);
        CHECK(sound_set_table("collision_grace", win, sizeof(win)) == 0);
        const int rows[] = {-8, -7, -1, 0, 7, 8, 15};
        for (unsigned r = 0; r < 7; r++)
            for (unsigned c = 0; c < 4; c++) {
                unsigned o = (unsigned)(rows[r] + 8) * 8 + c * 2;
                CHECK(sound_collision_grace(rows[r], c) == (int16_t)(win[o] | win[o + 1] << 8));
            }
#ifndef NDEBUG
        pid_t pid = fork();
        CHECK(pid >= 0);
        if (pid == 0) { freopen("/dev/null", "w", stderr); sound_collision_grace(16, 0); _exit(0); }
        int st = 0;
        CHECK(waitpid(pid, &st, 0) == pid && WIFSIGNALED(st) && WTERMSIG(st) == SIGABRT);
#endif
    }
    cdrom_close();
    puts("sound_tables: missing/short EXE, invalid input and cleared tables OK");
    return 0;
}
