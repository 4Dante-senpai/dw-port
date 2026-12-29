#ifndef PORT_GPU_SHADOW_H
#define PORT_GPU_SHADOW_H
#include <stdint.h>
#include "precise.h"
/* What the software Renderer draws, already decoded, for a second Renderer that keeps its own copy of VRAM. The software
 * one always runs: the pixels it writes are part of virtual time, and its VRAM is part of the game state. */
typedef struct { int x, y, r, g, b, u, v; Precise precise; } GpuVertex; /* precise: with the drawing offset; z 0: none */
typedef struct { int mode, tx, ty, cx, cy, raw; } GpuTexture;
enum { GPU_TRIANGLE, GPU_RECTANGLE, GPU_LINE };
enum { GPU_JOIN_NONE, GPU_JOIN_FIRST, GPU_JOIN_SECOND };
typedef struct {
    int kind;
    int x0, y0, x1, y1;        /* bounds inside the draw area, inclusive; empty (x0 > x1) only beside it, see beside */
    int left, right;           /* the same bounds before the cut at the sides of the draw area... */
    int area_x0, area_x1;      /* ...which are these */
    const GpuVertex *v;        /* 3 for a triangle (positive area, unless thin), 1 for a rectangle, 2 for a line */
    const GpuTexture *texture; /* NULL: untextured */
    int gouraud, semi, abr, dither;
    int thin;                  /* a triangle without area in whole pixels: only its precise positions may have some */
    int64_t du, dv;            /* 16.16 texture gradients along x, of a textured triangle */
    /* Halves of a quad on either side of their common edge: they share no pixel. The first one has the other's corner. */
    int join;
    const GpuVertex *corner;
    int flip_x, flip_y, tw_mask_x, tw_mask_y, tw_off_x, tw_off_y, set_mask, check_mask;
} GpuPrimitive;
typedef struct {
    void (*primitive)(const GpuPrimitive *);
    void (*transfer)(int x, int y, int w, int h); /* VRAM already changed there; wraps at the borders */
    int beside; /* also tell what falls up to this many pixels to the left or right of the draw area */
} GpuShadow;
void gpu_set_shadow(const GpuShadow *shadow); /* NULL: none */
#endif
