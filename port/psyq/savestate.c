#include "savestate.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "clock.h"
#include "playtest.h"

#define BUILD_SIZE 65 /* SHA-256 of the program, in hex */

static PortStateConfig config;
static struct { char *at; size_t size; } *ranges;
static size_t range_count, state_size;
static char build[BUILD_SIZE];
static char *cursor;

/* The ranges cross ASan's redzones between globals, so the copy is neither instrumented nor a memcpy. */
__attribute__((no_sanitize("address", "undefined")))
static void copy(void *to, const void *from, size_t size)
{
	volatile uint32_t *d = to;
	const uint32_t *s = from;
	size_t words = ((uintptr_t)to | (uintptr_t)from) & 3 ? 0 : size / 4;
	for (size_t i = 0; i < words; i++) d[i] = s[i];
	for (size_t i = words * 4; i < size; i++) ((volatile char *)to)[i] = ((const char *)from)[i];
}
static void count(void *data, size_t size) { (void)data; state_size += (size + 3) & ~3u; }
static void put(void *data, size_t size) { copy(cursor, data, size); cursor += (size + 3) & ~3u; }
static void get(void *data, size_t size) { copy(data, cursor, size); cursor += (size + 3) & ~3u; }

static void visit_all(PortStateVisit visit)
{
	for (size_t i = 0; i < range_count; i++) visit(ranges[i].at, ranges[i].size);
	port_crt_state(visit);
	port_playtest_state(visit);
	port_scene_state(visit);
	port_card_state(visit); /* after the ranges: it may override what they restored */
}

int port_state_prepare(const PortStateConfig *value)
{
	config = *value;
	if (!config.ranges && !config.save && !config.load) return 0;
	FILE *list = config.ranges ? fopen(config.ranges, "r") : NULL;
	unsigned long at, size;
	if (!list || fscanf(list, "build %64s", build) != 1) {
		fprintf(stderr, "savestate: cannot read the ranges\n");
		return -1;
	}
	while (fscanf(list, "%lx %lx", &at, &size) == 2) {
		ranges = realloc(ranges, (range_count + 1) * sizeof(*ranges));
		if (!ranges) return -1;
		ranges[range_count].at = (char *)at;
		ranges[range_count++].size = size;
	}
	fclose(list);
	visit_all(count);
	return 0;
}

size_t port_state_size(void) { return state_size; }

void port_state_put(void *buffer)
{
	cursor = buffer;
	visit_all(put);
}

void port_state_get(const void *buffer)
{
	cursor = (char *)buffer;
	visit_all(get);
	clock_adopt_thread();
	port_overlay_alias_drop();
}

static void run(const char *path, int load)
{
	int ok;
	char stamp[BUILD_SIZE] = "", *buffer = malloc(state_size);
	FILE *file = fopen(path, load ? "rb" : "wb");
	ok = file && buffer;
	if (ok && load) {
		ok = fread(stamp, 1, sizeof(stamp), file) == sizeof(stamp) && !memcmp(stamp, build, sizeof(stamp)) &&
		     fread(buffer, 1, state_size, file) == state_size && fgetc(file) == EOF;
	}
	if (ok && load) port_state_get(buffer);
	if (ok && !load) port_state_put(buffer);
	if (ok && !load) ok = fwrite(build, 1, sizeof(build), file) == sizeof(build) && fwrite(buffer, 1, state_size, file) == state_size;
	if (file && fclose(file)) ok = 0;
	free(buffer);
	if (!ok) {
		fprintf(stderr, "savestate: cannot %s %s%s\n", load ? "load" : "save", path,
		        *stamp && memcmp(stamp, build, sizeof(stamp)) ? ": it belongs to another build" : "");
		exit(1);
	}
	fprintf(stderr, "savestate: %s at VBlank %u\n", load ? "loaded" : "saved", port_playtest_vblank());
}

int port_state_pending(void) { return config.load || (plat_state_pending && plat_state_pending()); }

void port_state_point(void)
{
	if (config.load) {
		run(config.load, 1);
		config.load = NULL;
	}
	if (config.save && port_playtest_vblank() >= config.save_vblank) {
		run(config.save, 0);
		config.save = NULL;
	}
	if (plat_state_point) plat_state_point();
}
