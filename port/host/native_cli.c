/* Shared native command line and game startup. */
#include "../psyq/libpress.h"
#include "../psyq/sound_tables.h"
#include "native_cli.h"
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "../backend/cdrom.h"
#include "../psyq/crt.h"
#include "../psyq/death.h"
#include "../psyq/libgte.h"
#include "pack/sha256.h"
#include "card.h"

/* SHA-256 of tools/port/manifest/<version>.tsv, set by CMake: only a Pack built from it opens. */
#ifndef DW1_MANIFEST_SHA256
#error "DW1_MANIFEST_SHA256 must be defined by the build"
#endif

static int usage(const char *argv0)
{
	fprintf(stderr, "usage: %s [--headless] [--pack FILE] [--frames N] [--until-overlay]\n"
		                "  --seed N         initial rand() state (decimal or 0x hex, up to 0xFFFFFFFF; default 0x24040001)\n"
	                "  --pack FILE      the Pack of your disc (dw1-pack build); without it the disc is empty\n"
	                "  --card1 FILE --card2 FILE  native .mcd images; omitted slots are absent\n"
	                "  --frames N       exit with status 0 after N frames\n"
	                "  --vblanks N      exit N VBlanks after frame 0; report wall time from pacing anchor\n"
	                "  --speed N        wall clock factor, 1 to 4 (default 1); the game state does not change\n"
	                "  --capture-mark NAME --capture-vblank K --capture FILE  capture after mark + K VBlanks\n"
	                "  --digest FILE --digest-every N --record-inputs FILE  playtest observation\n"
		                "  --digest-sparse  hash the screen only every --digest-every VBlanks\n"
	                "  --state-ranges FILE [--save-state FILE --save-state-vblank K] [--load-state FILE]  save states\n"
	                "  --state-fd N [--input-fd M]  write one state record per VBlank to fd N; with M, lockstep masks\n"
	                "  --death-file FILE  on death, write state, recent inputs and frames to FILE\n"
	                "  --clock-trace FILE  write deterministic clock events\n"
	                "  --inputs FILE --inputs-from frame0|mark  latch wire button masks per VBlank\n"
	                "  --checkpoints FILE  capture ordered symbol[#n] entries and VBlank windows\n"
	                "  --state-vars FILE --state-trace FILE  record typed state and rand outputs\n"
	                "  --audio-pcm FILE --resolved-inputs FILE  raw stereo s16 and absolute input changes\n"
	                "  --audio-segments FILE  capture SPU trace/WAV segments instead of an image\n"
	                "  --until-overlay  exit with status 0 once the first overlay is loaded\n",
	        argv0);
	return 2;
}

int native_cli_parse(int argc, char **argv, NativeCli *options)
{
	*options = (NativeCli){.speed = 1};
	long frames = 0;
	PortCapture config = {.state_fd = -1, .input_fd = -1};
	int until_overlay = 0;
	int death_fd = -1;
	const char *pack = NULL;
	const char *cards[2] = {NULL, NULL};
	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--headless")) {
			options->headless = 1;
			continue;
		}
		if (!strcmp(argv[i], "--digest-sparse")) {
			config.digest_sparse = 1;
			continue;
		}
		if (!strcmp(argv[i], "--until-overlay")) {
			until_overlay = 1;
			continue;
		}
		if (!strcmp(argv[i], "--pack") && i + 1 < argc) {
			pack = argv[++i];
			continue;
		}
		if (i + 1 < argc) {
			if (!strcmp(argv[i], "--seed")) {
				char *end; const char *value = argv[++i]; errno = 0;
				unsigned long seed = strtoul(value, &end, value[0] == '0' && (value[1] == 'x' || value[1] == 'X') ? 16 : 10);
				if (options->has_seed || errno || *value < '0' || *value > '9' || *end || seed > 0xFFFFFFFFul) return usage(argv[0]);
				options->has_seed = 1; options->seed = seed;
				continue;
			}
			if (!strcmp(argv[i], "--speed")) {
				const char *value = argv[++i];
				if (*value < '1' || *value > '4' || value[1]) return usage(argv[0]);
				options->speed = *value - '0';
				continue;
			}
			if (!strcmp(argv[i], "--digest-every")) {
                char *end; const char *value = argv[++i]; errno = 0;
                config.digest_every = strtoul(value, &end, 10);
                if (errno || *value < '0' || *value > '9' || *end || !config.digest_every || config.digest_every > UINT_MAX) return usage(argv[0]);
                continue;
            }
            if (!strcmp(argv[i], "--state-fd") || !strcmp(argv[i], "--input-fd")) {
                int *target = argv[i][2] == 's' ? &config.state_fd : &config.input_fd;
                char *end; const char *value = argv[++i]; errno = 0;
                unsigned long fd = strtoul(value, &end, 10);
                if (errno || *value < '0' || *value > '9' || *end || fd > INT_MAX || *target >= 0 ||
                    fcntl((int)fd, F_GETFD) < 0) return usage(argv[0]);
                *target = (int)fd;
                continue;
            }
            if (!strcmp(argv[i], "--death-file")) {
                const char *path = argv[++i];
                if (death_fd >= 0 || !*path) return usage(argv[0]);
                death_fd = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0600);
                if (death_fd < 0) { perror("dw1: death file"); return usage(argv[0]); }
                continue;
            }
            if (!strcmp(argv[i], "--state-ranges")) { config.state.ranges = argv[++i]; continue; }
            if (!strcmp(argv[i], "--load-state")) { config.state.load = argv[++i]; continue; }
            if (!strcmp(argv[i], "--save-state")) { config.state.save = argv[++i]; continue; }
            if (!strcmp(argv[i], "--save-state-vblank")) {
                char *end; const char *value = argv[++i]; errno = 0;
                config.state.save_vblank = strtoul(value, &end, 10);
                if (errno || *value < '0' || *value > '9' || *end) return usage(argv[0]);
                continue;
            }
            if (!strcmp(argv[i], "--digest")) { config.digest = argv[++i]; continue; }
            if (!strcmp(argv[i], "--record-inputs")) { config.record_inputs = argv[++i]; continue; }
            if (!strcmp(argv[i], "--vblanks")) {
				char *end;
				const char *value = argv[++i];
				errno = 0;
				config.vblank_limit = strtoul(value, &end, 10);
				if (!errno && *value >= '0' && *value <= '9' && !*end &&
				    config.vblank_limit > 0 && config.vblank_limit <= UINT_MAX) continue;
				return usage(argv[0]);
			}
			if (!strcmp(argv[i], "--card1")) { cards[0] = argv[++i]; continue; }
			if (!strcmp(argv[i], "--card2")) { cards[1] = argv[++i]; continue; }
			if (!strcmp(argv[i], "--audio-pcm")) { config.audio_pcm = argv[++i]; continue; }
			if (!strcmp(argv[i], "--resolved-inputs")) { config.resolved_inputs = argv[++i]; continue; }
			if (!strcmp(argv[i], "--audio-segments")) { config.audio_segments = argv[++i]; continue; }
			if (!strcmp(argv[i], "--inputs")) { config.inputs = argv[++i]; continue; }
			if (!strcmp(argv[i], "--checkpoints")) { config.checkpoints = argv[++i]; continue; }
			if (!strcmp(argv[i], "--inputs-from")) { config.inputs_from = argv[++i]; continue; }
			if (!strcmp(argv[i], "--state-vars")) { config.state_vars = argv[++i]; continue; }
			if (!strcmp(argv[i], "--state-trace")) { config.state_trace = argv[++i]; continue; }
			if (!strcmp(argv[i], "--capture-mark")) {
				config.mark = argv[++i];
				continue;
			}
			if (!strcmp(argv[i], "--capture")) {
				config.capture = argv[++i];
				continue;
			}
			if (!strcmp(argv[i], "--clock-trace")) {
				config.clock_trace = argv[++i];
				continue;
			}
			if (!strcmp(argv[i], "--capture-vblank")) {
				char *end;
				const char *value = argv[++i];
				errno = 0;
				config.vblank = strtoul(value, &end, 10);
				if (!errno && *value >= '0' && *value <= '9' && !*end &&
				    config.vblank > 0 && config.vblank <= UINT_MAX)
					continue;
				return usage(argv[0]);
			}
		}
		if (!strcmp(argv[i], "--frames") && i + 1 < argc) {
			char *end;
			frames = strtol(argv[++i], &end, 10);
			if (*end == '\0' && frames > 0)
				continue;
		}
		return usage(argv[0]);
	}
	if (config.audio_segments && (!*config.audio_segments || !config.mark || !*config.mark ||
	    !config.checkpoints || !*config.checkpoints || config.capture || config.state_vars || config.vblank))
		return usage(argv[0]);
	if (!config.audio_segments && (config.mark || config.capture || config.vblank) &&
	    (!config.mark || !*config.mark || !config.capture || !*config.capture || !config.vblank))
		return usage(argv[0]);
	if (config.input_fd >= 0 && (config.state_fd < 0 || config.inputs || config.checkpoints ||
	    config.state_fd == config.input_fd)) return usage(argv[0]);
	if ((config.inputs_from && strcmp(config.inputs_from, "mark") && strcmp(config.inputs_from, "frame0")) ||
	    (!!config.state_vars != !!config.state_trace)) return usage(argv[0]);
	if ((config.checkpoints || config.state_vars || (config.inputs_from && !strcmp(config.inputs_from, "mark"))) && !config.mark)
		return usage(argv[0]);
	options->death_fd = death_fd;
	options->frames = frames;
	options->until_overlay = until_overlay;
	options->capture = config;
	options->pack = pack;
	options->cards[0] = cards[0]; options->cards[1] = cards[1];
	return 0;
}

int native_cli_run(const NativeCli *options)
{
	port_death_install(options->death_fd);
	const char *pack = options->pack;
	const char *const *cards = options->cards;
	if (pack) {
		char err[1024];
		if (cdrom_open(pack, DW1_MANIFEST_SHA256, err, sizeof(err)) != 0) {
			fprintf(stderr, "dw1: %s\n", err);
			return 1;
		}
		if (libgte_load_tables(err, sizeof(err)) != 0 || libpress_load_tables(err, sizeof(err)) != 0 || sound_load_tables(err, sizeof(err)) != 0) {
			fprintf(stderr, "dw1: %s\n", err);
			cdrom_close();
			return 1;
		}
		const char *names[] = {"rsin_tbl", "SQRT", "rcossin_tbl", "ratan_tbl"};
		for (unsigned i = 0; i < sizeof(names) / sizeof(names[0]); i++) {
			size_t size;
			const void *data = libgte_table(names[i], &size);
			Sha256 hash;
			uint8_t digest[32];
			Sha256_Init(&hash); Sha256_Update(&hash, data, size); Sha256_Final(&hash, digest);
			printf("port: libgte table %s sha256 ", names[i]);
			for (unsigned j = 0; j < sizeof(digest); j++) printf("%02x", digest[j]);
			printf("\n");
		}
		const char *press_names[] = {"mdec_iq", "mdec_coef", "data_2"};
		for (unsigned i = 0; i < sizeof(press_names) / sizeof(press_names[0]); i++) {
			size_t size;
			const void *data = libpress_table(press_names[i], &size);
			Sha256 hash;
			uint8_t digest[32];
			Sha256_Init(&hash); Sha256_Update(&hash, data, size); Sha256_Final(&hash, digest);
			printf("port: libpress table %s sha256 ", press_names[i]);
			for (unsigned j = 0; j < sizeof(digest); j++) printf("%02x", digest[j]);
			printf("\n");
		}
		const char *sound_names[] = {"_spu_rev_startaddr", "_spu_rev_param", "_svm_ptable"};
		for (unsigned i = 0; i < sizeof(sound_names) / sizeof(sound_names[0]); i++) {
			size_t size;
			const void *data = sound_table(sound_names[i], &size);
			Sha256 hash;
			uint8_t digest[32];
			Sha256_Init(&hash); Sha256_Update(&hash, data, size); Sha256_Final(&hash, digest);
			printf("port: sound table %s sha256 ", sound_names[i]);
			for (unsigned j = 0; j < sizeof(digest); j++) printf("%02x", digest[j]);
			printf("\n");
		}
	}
	host_card_open(0, cards[0]);
	host_card_open(1, cards[1]);
	if (options->has_seed) srand((unsigned)options->seed);
	int result = port_run_game(options->frames, options->until_overlay, &options->capture);
	host_card_close(0); host_card_close(1);
	return result;
}
