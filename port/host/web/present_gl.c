/* Software display -> RGBA texture, or the WebGL2 Renderer's own VRAM, at the resolution it has, on the game thread's OffscreenCanvas. The game thread
 * never returns to its event loop, so the browser would not compose that canvas, and an ImageBitmap
 * sent to another thread is never freed (Chromium releases it on the sender's loop): each frame is
 * read back to shared memory and the main thread paints the newest one (showFrames in
 * port/web/dev/index.html), so nothing can queue. */
#include <GLES3/gl3.h>
#include <emscripten.h>
#include <emscripten/html5.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include "../plat.h"
#include "../../backend/gpu.h"
#include "../../backend/gpu_gl/gpu_gl.h"
#include "../../backend/gpu_shadow.h"
#include "../../psyq/port.h"
#include "pace.h"
extern int plat_pattern, plat_validation, plat_renderer_check;
extern _Atomic int plat_renderer_scale, plat_renderer_smooth, plat_renderer_wide;
/* The Shell, from the main thread, at any moment: scale 0 is the software Renderer. */
EMSCRIPTEN_KEEPALIVE void web_renderer_set(int scale, int smooth, int wide)
{
    plat_renderer_scale = scale; plat_renderer_smooth = smooth; plat_renderer_wide = wide;
}
static EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context;
static uint32_t display[640 * 480];
/* Output pixels: 320 x 240, the size of the game, with room for 16:9 at every scale; a larger display falls back to 1x. */
#define PIXELS ((320 + 2 * GPU_GL_BESIDE) * GPU_GL_SCALES * 240 * GPU_GL_SCALES)
static unsigned char rgba[640 * 480 * 4], *actual;
/* Painted by showFrames at each animation frame: seq is odd while the frame is being written. */
static struct {
    _Atomic uint32_t seq;
    uint32_t width, height;
    unsigned char *pixels; /* set with the first frame */
    uint32_t detail; /* output pixels per console pixel on each axis */
} shown;
static GLuint texture, program;
static GLuint shader(GLenum type, const char *source)
{
    GLuint s = glCreateShader(type);
    glShaderSource(s, 1, &source, NULL); glCompileShader(s);
    GLint ok; glGetShaderiv(s, GL_COMPILE_STATUS, &ok); PORT_ASSERT(ok);
    return s;
}
static void init(void)
{
    EmscriptenWebGLContextAttributes a;
    emscripten_webgl_init_context_attributes(&a);
    a.majorVersion = 2; a.alpha = 0; a.antialias = 0; a.preserveDrawingBuffer = plat_validation;
    context = emscripten_webgl_create_context("#canvas", &a); PORT_ASSERT(context > 0);
    PORT_ASSERT(emscripten_webgl_make_context_current(context) == EMSCRIPTEN_RESULT_SUCCESS);
    GLuint vs = shader(GL_VERTEX_SHADER, "#version 300 es\n"
        "out vec2 uv; void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));"
        "uv=vec2(p.x,1.0-p.y);gl_Position=vec4(p*2.0-1.0,0,1);}");
    GLuint fs = shader(GL_FRAGMENT_SHADER, "#version 300 es\nprecision highp float;"
        "in vec2 uv;uniform sampler2D image;out vec4 color;void main(){color=texture(image,uv);}");
    program = glCreateProgram(); glAttachShader(program, vs); glAttachShader(program, fs);
    glLinkProgram(program); GLint ok; glGetProgramiv(program, GL_LINK_STATUS, &ok); PORT_ASSERT(ok);
    glDeleteShader(vs); glDeleteShader(fs);
    glGenTextures(1, &texture); glBindTexture(GL_TEXTURE_2D, texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glDisable(GL_DITHER);
    /* Heap: static data must stay below 16 MB (psyq/crt.c). */
    actual = malloc(PIXELS * 4); shown.pixels = malloc(PIXELS * 4); PORT_ASSERT(actual && shown.pixels);
}
EMSCRIPTEN_KEEPALIVE void *web_frame_address(void) { return &shown; }
/* actual holds the frame as glReadPixels returns it, bottom row first. */
static void show(int w, int h, int detail)
{
    atomic_fetch_add(&shown.seq, 1);
    shown.width = w; shown.height = h; shown.detail = detail;
    for (int y = 0; y < h; y++) memcpy(&shown.pixels[4 * y * w], &actual[4 * (h - 1 - y) * w], 4 * w);
    atomic_fetch_add(&shown.seq, 1);
}
/* The browser took the GPU away (driver reset, sleep). The software picture goes on without WebGL, so the game does not
 * stop; the video options come back when the page is loaded again. */
static int lost;
static _Atomic int lose; /* tests only */
EMSCRIPTEN_KEEPALIVE void web_context_lose(void) { lose = 1; }
static int context_lost(void)
{
    if (lost) return 1;
    if (atomic_exchange(&lose, 0)) EM_ASM({ GL.currentContext.GLctx.getExtension('WEBGL_lose_context').loseContext(); });
    if (!emscripten_is_webgl_context_lost(context)) return 0;
    lost = 1;
    gpu_gl_enable(0, 0, 0);
    fprintf(stderr, "dw1: WebGL context lost, the software picture goes on\n");
    return 1;
}
/* A replay after a load only has to catch up: the software Renderer draws it, and the GPU starts from the VRAM at its end. */
int web_state_replaying(void);
static int wanted_scale(void) { return web_state_replaying() ? 0 : plat_renderer_scale; }
static int asked_scale, asked_smooth, asked_wide; /* the last request; what is in use can be less (gpu_gl_enable) */
void web_renderer_reload(void)
{
    /* A loaded state brings the shadow of the page that saved it. «Continuar» loads before the first frame makes the
     * context: nothing to draw on yet, so that frame asks again. */
    if (!context || lost) gpu_set_shadow(NULL);
    if (!context) { asked_scale = asked_smooth = asked_wide = 0; return; }
    asked_scale = wanted_scale(); asked_smooth = plat_renderer_smooth; asked_wide = plat_renderer_wide;
    if (!lost) gpu_gl_enable(asked_scale, asked_smooth, asked_wide);
}
/* --renderer-check: the whole VRAM of both Renderers. Differences stay in it, so not every frame needs a look. */
static void compare(long frame)
{
    static uint16_t *vram;
    if (!vram) vram = malloc(GPU_VRAM_W * GPU_VRAM_H * 2);
    PORT_ASSERT(vram);
    int different = 0, first = -1;
    gpu_gl_read(vram);
    for (int i = 0; i < GPU_VRAM_W * GPU_VRAM_H; i++) if (vram[i] != gpu_vram()[i] && !different++) first = i;
    MAIN_THREAD_EM_ASM({
        const check = (Module.rendererCheck = Module.rendererCheck || ({frames: 0, different: []}));
        check.frames++;
        if ($1) check.different.push([$0, $1, $2 % 1024, $2 >> 10]);
    }, (int)frame, different, first);
    if (different) web_renderer_reload();
}
static uint32_t wide_frames; /* shown in 16:9, for the tests */
EMSCRIPTEN_KEEPALIVE uint32_t web_wide_frames(void) { return wide_frames; }
static int early;
static void present(long frame);
void web_present_early(void)
{
    if (plat_validation || early) return;
    present(-1); early = 1;
}
void plat_present(long frame)
{
    if (!early) present(frame);
    early = 0;
    web_pace();
}
static void present(long frame)
{
    static long count;
    if (frame < 0) frame = count;
    count = frame + 1;
    double start = emscripten_get_now();
    if (!context) init();
    /* VRAM is copied at the first frame, whatever the game drew before it. */
    if (wanted_scale() != asked_scale || plat_renderer_smooth != asked_smooth || plat_renderer_wide != asked_wide) web_renderer_reload();
    if (!plat_validation && web_state_replaying() && frame % 8) return;
    if (plat_renderer_check && gpu_gl_scale() && frame % 10 == 0) compare(frame);
    if (plat_pattern) {
        static uint16_t pattern[320 * 240];
        for (int y = 0; y < 240; y++) for (int x = 0; x < 320; x++)
            pattern[y * 320 + x] = ((x + frame) & 31) | (((y + 2 * frame) & 31) << 5) | (((x + y + 3 * frame) & 31) << 10);
        gpu_load(0, 0, 320, 240, pattern);
        gpu_set_display(0, 0, 320, 240, 0); gpu_set_display_enable(1);
    }
    int w = 320, h = 240;
    if (!gpu_read_display(display, &w, &h)) {
        for (int i = 0; i < w * h; i++) display[i] = 0;
    }
    for (int i = 0; i < w * h; i++) {
        rgba[4*i] = display[i] >> 16; rgba[4*i+1] = display[i] >> 8;
        rgba[4*i+2] = display[i]; rgba[4*i+3] = 255;
    }
    if (context_lost()) {
        for (int i = 0; i < h; i++) memcpy(&actual[4 * i * w], &rgba[4 * (h - 1 - i) * w], 4 * w);
        show(w, h, 1);
        return;
    }
    int x, y, gl = gpu_gl_scale() && gpu_display_origin(&x, &y) && w * h * gpu_gl_scale() * gpu_gl_scale() <= PIXELS;
    int n = gl ? gpu_gl_scale() : 1;
    /* 16:9 has the same size in every scene: black bars where there is nothing to show beside the 4:3 image. */
    int bar = asked_wide && w == 320 && h == 240 ? GPU_GL_BESIDE : 0, full = w + 2 * bar;
    PORT_ASSERT(emscripten_set_canvas_element_size("#canvas", full * n, h * n) == EMSCRIPTEN_RESULT_SUCCESS);
    if (bar) { glClearColor(0, 0, 0, 1); glClear(GL_COLOR_BUFFER_BIT); }
    if (gl && bar && gpu_gl_display_wide(x, y, w, h)) wide_frames++;
    else if (gl) gpu_gl_display(x, y, w, h, bar);
    else {
        glViewport(bar, 0, w, h);
        glUseProgram(program); glBindTexture(GL_TEXTURE_2D, texture);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
    double elapsed = emscripten_get_now() - start;
    w = full * n; h *= n;
    glReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, actual);
    if (!plat_validation) { show(w, h, n); return; }
    PORT_ASSERT(glGetError() == GL_NO_ERROR);
    int different = 0, first = -1;
    if (n == 1 && !bar) for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
        int i = y*w+x, j = (h-1-y)*w+x;
        if (actual[4*j] != rgba[4*i] || actual[4*j+1] != rgba[4*i+1] ||
            actual[4*j+2] != rgba[4*i+2] || actual[4*j+3] != rgba[4*i+3]) {
            if (first < 0) first = i;
            different++;
        }
    }
    MAIN_THREAD_EM_ASM({
        Module.presentations.push({frame:$0, width:$1, height:$2, different:$3, first:$4, ms:$5, pixels:Array.from(HEAPU8.subarray($6, $6 + $1 * $2 * 4))});
    }, (int)frame, w, h, different, first, elapsed, actual);
    show(w, h, n);
}
