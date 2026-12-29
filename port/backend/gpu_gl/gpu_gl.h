#ifndef PORT_GPU_GL_H
#define PORT_GPU_GL_H
#include <stdint.h>
/* WebGL2 Renderer (stories 5.1 to 5.4). Every call needs the context current.
 * scale: pixels per console pixel on each axis, 1 to GPU_GL_SCALES; 0 turns it off. smooth: precise vertices also at 1x, and
 * textures with perspective. wide: also draws GPU_GL_BESIDE pixels to each side of the display, for 16:9. Copies VRAM from the software Renderer, so call it again after a save state is loaded. */
#define GPU_GL_SCALES 4
#define GPU_GL_BESIDE 53 /* 320 + 2 * 53 = 426 x 240 */
int gpu_gl_enable(int scale, int smooth, int wide); /* the scale in use: lower if textures cannot be that large, 0 if WebGL2 failed */
int gpu_gl_scale(void); /* 0: off */
void gpu_gl_display(int x, int y, int w, int h, int bar); /* that part of VRAM, scaled, on the current framebuffer; 15-bit colour. bar: to the left, in console pixels */
/* 16:9: returns 0 without drawing unless the scene of that display is 3D to its borders. The framebuffer is
 * w + 2 * GPU_GL_BESIDE wide. */
int gpu_gl_display_wide(int x, int y, int w, int h);
void gpu_gl_read(uint16_t *vram);                /* the whole VRAM at 1x (one pixel of each block), for the tests */
#endif
