#ifndef PORT_GPU_GL_H
#define PORT_GPU_GL_H
#include <stdint.h>
/* WebGL2 Renderer (stories 5.1 to 5.3). Every call needs the context current.
 * scale: pixels per console pixel on each axis, 1 to GPU_GL_SCALES; 0 turns it off. smooth: precise vertices also at 1x, and
 * textures with perspective. Copies VRAM from the software Renderer, so call it again after a save state is loaded. */
#define GPU_GL_SCALES 4
int gpu_gl_enable(int scale, int smooth); /* the scale in use: lower if textures cannot be that large, 0 if WebGL2 failed */
int gpu_gl_scale(void); /* 0: off */
void gpu_gl_display(int x, int y, int w, int h); /* that part of VRAM, scaled, on the current framebuffer; 15-bit colour */
void gpu_gl_read(uint16_t *vram);                /* the whole VRAM at 1x (one pixel of each block), for the tests */
#endif
