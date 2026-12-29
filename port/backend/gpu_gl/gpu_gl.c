/* WebGL2 Renderer: a copy of VRAM drawn by the GPU, from the primitives the software Renderer decodes. A fragment shader
 * repeats the integer arithmetic of gpu_soft.c for each pixel of the bounds of a primitive, so no result depends on how
 * a GPU rasterizes, interpolates or blends.
 *
 * Shaders cannot read the texture they draw on. `target` is drawn on, `source` is read (texels, and the background of
 * semi-transparent and mask-checked primitives); `dirty` bounds what differs. A primitive that reads there first draws the
 * pending ones and copies that rectangle.
 *
 * Above 1x every console pixel is a block. 2D draws whole blocks with the same arithmetic; only polygons whose vertices
 * have precise positions (../precise.h) use the pixels in between.
 *
 * 16:9 needs what falls beside the 320 pixels of the display, and in VRAM there are textures. With `wide` the surfaces have
 * twice the rows, and what is drawn on a display buffer is drawn again, WIDE_Y rows below and moved to the right to leave
 * room on the left. Texels always come from the first half. */
#include "gpu_gl.h"
#include "../gpu.h"
#include "../gpu_shadow.h"
#include "../precise.h"
#include <GLES3/gl3.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { int x0, y0, x1, y1; } Rect;
typedef struct { GLint bounds[4], v01[4], v2[4], colors[4], uv[4]; } Instance; /* as the shader reads them */
#define INSTANCES 2048
static Instance pending[INSTANCES];
static int count, scale, smooth, wide;
#define WIDE_Y GPU_VRAM_H
#define CLEAN (Rect){GPU_VRAM_W, 2 * GPU_VRAM_H, -1, -1}
static Rect dirty[2]; /* of VRAM and of the wide copy */
/* Pixels covered in each display buffer (0 to 239 and 240 to 479) by pictures and by 3D, to tell a 3D scene. */
static struct { double flat, solid; } covered[2];
static int last_buffer = -1;
static GLuint target, source, target_fbo, source_fbo, program, show_program, vao, buffer;
static GLuint staging, staging_fbo; /* VRAM at 1x, on the way in and out */
static GLint draw_scale, draw_rows, show_scale, show_area, show_bar;

static const char vertex_source[] = "#version 300 es\n"
"layout(location=0) in ivec4 bounds;layout(location=1) in ivec4 a1;layout(location=2) in ivec4 a2;\n"
"layout(location=3) in ivec4 a3;layout(location=4) in ivec4 a4;\n"
"flat out ivec4 v01,v2,colors,uv;uniform int scale;uniform int rows;\n"
"void main(){v01=a1;v2=a2;colors=a3;uv=a4;\n"
" vec2 p=vec2((gl_VertexID&1)!=0?bounds.z+1:bounds.x,(gl_VertexID&2)!=0?bounds.w+1:bounds.y);\n"
" gl_Position=vec4(2.0*p/vec2(1024,rows)-1.0,0,1);}\n";
#define PRECISE 3 /* a fourth kind for the shader */
#define STEPS 8   /* positions of its vertices per output pixel */

/* colors.w: 0 textured, 1 gouraud, 2 semi, 3-4 abr, 5 dither, 6 raw, 7-8 mode, 9 set mask, 10 check mask, 11-12 kind,
 * 26 wide copy, 13 flip x, 14 flip y, 15 du < 0, 16-17 |du| bits 32-33, 18 dv < 0, 19-20 |dv| bits 32-33, 21-24 page x, 25 page y.
 * v2: x, y, |du|, |dv|; precise: x, y, and 1/z of the three vertices in 16 bits each, the nearest one 65535.
 * uv: uv0 | uv1 << 16, uv2, clut x | clut y << 16, texture window. */
static const char fragment_source[] = "#version 300 es\n"
"precision highp float;precision highp int;precision highp usampler2D;\n"
"uniform usampler2D vram;uniform int scale;flat in ivec4 v01,v2,colors,uv;out uint color;\n"
"bool on(int b){return ((colors.w>>b)&1)!=0;}\n"
"int bits(int b,int m){return (colors.w>>b)&m;}\n"
"ivec3 rgb(int c){return ivec3(c&255,(c>>8)&255,(c>>16)&255);}\n"
"int at(int x,int y){return int(texelFetch(vram,ivec2(x&1023,y&511)*scale,0).r);}\n"
"int edge(ivec2 a,ivec2 b,ivec2 p){return (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);}\n"
"bool tl(ivec2 a,ivec2 b){return b.y<a.y||(b.y==a.y&&b.x>a.x);}\n"
/* a*n*65536/d towards zero, without the 64-bit product. */
"int ratio(int a,int n,int d){int m=a*n;uint q=uint(abs(m)),e=uint(d);uint r=(q/e)*65536u+((q%e)*65536u)/e;return m<0?-int(r):int(r);}\n"
/* offset*g/65536 towards zero, modulo 2^32: only bits 16 to 23 of the sum are used. */
"int along(int offset,int low,int high,bool negative){uint o=uint(offset),h=o>>16,l=o&65535u,m=uint(low);\n"
" uint r=h*m+l*((m>>16)|(uint(high)<<16))+((l*(m&65535u))>>16);return negative?-int(r):int(r);}\n"
"int texel(int u,int v){int w=uv.w;\n"
" u=((u&~(w&255))|((w>>16)&w&255))&255;v=((v&~((w>>8)&255))|((w>>24)&(w>>8)&255))&255;\n"
" int x=bits(21,15)*64,y=bits(25,1)*256+v,cx=uv.z&65535,cy=uv.z>>16,mode=bits(7,3);\n"
" if(mode==0)return at(cx+((at(x+(u>>2),y)>>((u&3)*4))&15),cy);\n"
" if(mode==1)return at(cx+((at(x+(u>>1),y)>>((u&1)*8))&255),cy);\n"
" return at(x+u,y);}\n"
"const int dithers[16]=int[16](-4,0,-3,1,2,-2,3,-1,-3,1,-4,0,3,-1,2,-2);\n"
"void main(){ivec2 o=ivec2(gl_FragCoord.xy),b0=o;if(on(26))o-=ivec2(53,512)*scale;\n"
" ivec2 p=ivec2(floor(vec2(o)/float(scale)));int kind=bits(11,3),u=0,v=0;ivec3 c=rgb(colors.x);\n"
" if(kind==0){ivec2 q[3]=ivec2[3](v01.xy,v01.zw,v2.xy);\n"
"  int w0=edge(q[1],q[2],p),w1=edge(q[2],q[0],p),w2=edge(q[0],q[1],p);\n"
"  if(w0<0||w1<0||w2<0||(w0==0&&!tl(q[1],q[2]))||(w1==0&&!tl(q[2],q[0]))||(w2==0&&!tl(q[0],q[1])))discard;\n"
"  if(on(1))c=(c*w0+rgb(colors.y)*w1+rgb(colors.z)*w2)/(w0+w1+w2);\n"
"  if(on(0)){ivec2 t[3]=ivec2[3](ivec2(uv.x&255,(uv.x>>8)&255),ivec2((uv.x>>16)&255,(uv.x>>24)&255),ivec2(uv.y&255,(uv.y>>8)&255));\n"
"   bool found=false;int left=0,ru=0,rv=0;\n"
"   for(int i=0;i<3;i++){int j=i==2?0:i+1,lo=q[i].y>q[j].y?j:i,hi=lo==i?j:i;\n"
"    if(p.y<q[lo].y||p.y>=q[hi].y)continue;\n"
"    int n=p.y-q[lo].y,d=q[hi].y-q[lo].y,x=q[lo].x*65536+ratio(q[hi].x-q[lo].x,n,d);\n"
"    if(!found||x<left){left=x;ru=t[lo].x*65536+ratio(t[hi].x-t[lo].x,n,d);rv=t[lo].y*65536+ratio(t[hi].y-t[lo].y,n,d);found=true;}}\n"
"   int from=p.x*65536-left;u=(ru+along(from,v2.z,bits(16,3),on(15))+32768)>>16;v=(rv+along(from,v2.w,bits(19,3),on(18))+32768)>>16;}\n"
" }else if(kind==1){ivec2 d=p-v01.xy;u=(uv.x&255)+(on(13)?-d.x:d.x);v=((uv.x>>8)&255)+(on(14)?-d.y:d.y);\n"
" }else if(kind==3){ivec2 q=o*8+4;ivec3 w=ivec3(edge(v01.zw,v2.xy,q),edge(v2.xy,v01.xy,q),edge(v01.xy,v01.zw,q));\n"
"  if(w.x<0||w.y<0||w.z<0||(w.x==0&&!tl(v01.zw,v2.xy))||(w.y==0&&!tl(v2.xy,v01.xy))||(w.z==0&&!tl(v01.xy,v01.zw)))discard;\n"
"  vec3 f=vec3(w)/float(w.x+w.y+w.z);\n"
"  if(on(1))c=clamp(ivec3(vec3(c)*f.x+vec3(rgb(colors.y))*f.y+vec3(rgb(colors.z))*f.z+0.002),0,255);\n"
"  if(on(0)){f*=vec3(v2.z&65535,(v2.z>>16)&65535,v2.w);f/=f.x+f.y+f.z;\n"
"   vec2 t=vec2(uv.x&255,(uv.x>>8)&255)*f.x+vec2((uv.x>>16)&255,(uv.x>>24)&255)*f.y+vec2(uv.y&255,(uv.y>>8)&255)*f.z;\n"
"   u=int(t.x+0.002);v=int(t.y+0.002);}\n"
"  p=o;\n"
" }else{ivec2 d=v01.zw-v01.xy,s=abs(d);int n=max(s.x,s.y);\n"
"  if(n>0){int i=s.x>=s.y?abs(p.x-v01.x):abs(p.y-v01.y);\n"
"   if(p.x!=v01.x+((ratio(d.x,i,n)+32768)>>16)||p.y!=v01.y+((ratio(d.y,i,n)+32768)>>16))discard;\n"
"   if(on(1))c+=(rgb(colors.y)-c)*i/n;}\n"
" }\n"
" int e=on(5)?dithers[(p.y&3)*4+(p.x&3)]:0,mask=on(9)?32768:0;bool semi=on(2);\n"
" if(on(0)){int t=texel(u,v);if(t==0)discard;ivec3 k=ivec3(t&31,(t>>5)&31,(t>>10)&31);\n"
"  c=on(6)?k:clamp(((k*c)>>4)+e,0,255)>>3;mask|=t&32768;semi=semi&&(t&32768)!=0;\n"
" }else c=clamp(c+e,0,255)>>3;\n"
" if(semi||on(10)){int b=int(texelFetch(vram,b0,0).r);if(on(10)&&(b&32768)!=0)discard;\n"
"  if(semi){ivec3 k=ivec3(b&31,(b>>5)&31,(b>>10)&31);int m=bits(3,3);\n"
"   c=clamp(m==0?(k+c)>>1:m==1?k+c:m==2?k-c:k+(c>>2),0,31);}}\n"
" color=uint(c.r|(c.g<<5)|(c.b<<10)|mask);}\n";

/* The first row of VRAM goes to the top of the framebuffer. */
static const char show_vertex[] = "#version 300 es\n"
"void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.0-1.0,0,1);}\n";
static const char show_fragment[] = "#version 300 es\n"
"precision highp float;precision highp int;precision highp usampler2D;uniform usampler2D vram;uniform ivec4 area;uniform int scale;uniform int bar;out vec4 color;\n"
"void main(){ivec2 p=ivec2(gl_FragCoord.xy)-ivec2(bar,0);p.y=area.w*scale-1-p.y;int c=int(texelFetch(vram,area.y>=512?area.xy*scale+p:(area.xy*scale+p)%(ivec2(1024,512)*scale),0).r);\n"
" ivec3 k=ivec3(c&31,(c>>5)&31,(c>>10)&31);color=vec4(vec3((k<<3)|(k>>2))/255.0,1);}\n";

static int check(GLuint object, GLint ok, void (*get_log)(GLuint, GLsizei, GLsizei *, GLchar *))
{
    char log[1024] = "";
    if (ok) return 1;
    get_log(object, sizeof(log), NULL, log);
    fprintf(stderr, "gpu_gl: %s\n", log);
    return 0;
}
/* 0 when the driver refuses it. */
static GLuint link(const char *vertex, const char *fragment)
{
    const char *sources[] = {vertex, fragment};
    GLuint linked = glCreateProgram();
    GLint ok;
    int good = 1;
    for (int i = 0; i < 2; i++) {
        GLuint shader = glCreateShader(i ? GL_FRAGMENT_SHADER : GL_VERTEX_SHADER);
        glShaderSource(shader, 1, &sources[i], NULL); glCompileShader(shader);
        glGetShaderiv(shader, GL_COMPILE_STATUS, &ok); good &= check(shader, ok, glGetShaderInfoLog);
        glAttachShader(linked, shader); glDeleteShader(shader);
    }
    glLinkProgram(linked); glGetProgramiv(linked, GL_LINK_STATUS, &ok);
    if (good && check(linked, ok, glGetProgramInfoLog)) return linked;
    glDeleteProgram(linked);
    return 0;
}
static int surface(GLuint *texture, GLuint *fbo, int n, int rows)
{
    glDeleteTextures(1, texture); glDeleteFramebuffers(1, fbo);
    glGenTextures(1, texture); glBindTexture(GL_TEXTURE_2D, *texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexStorage2D(GL_TEXTURE_2D, 1, GL_R16UI, GPU_VRAM_W * n, rows * n);
    glGenFramebuffers(1, fbo); glBindFramebuffer(GL_FRAMEBUFFER, *fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, *texture, 0);
    return glCheckFramebufferStatus(GL_FRAMEBUFFER) == GL_FRAMEBUFFER_COMPLETE;
}
static int init(void)
{
    program = link(vertex_source, fragment_source);
    show_program = link(show_vertex, show_fragment);
    if (!program || !show_program) return 0;
    show_area = glGetUniformLocation(show_program, "area");
    show_bar = glGetUniformLocation(show_program, "bar");
    show_scale = glGetUniformLocation(show_program, "scale"); draw_scale = glGetUniformLocation(program, "scale"); draw_rows = glGetUniformLocation(program, "rows");
    if (!surface(&staging, &staging_fbo, 1, GPU_VRAM_H)) return 0;
    glGenVertexArrays(1, &vao); glBindVertexArray(vao);
    glGenBuffers(1, &buffer); glBindBuffer(GL_ARRAY_BUFFER, buffer);
    for (int i = 0; i < 5; i++) {
        glEnableVertexAttribArray(i); glVertexAttribDivisor(i, 1);
        glVertexAttribIPointer(i, 4, GL_INT, sizeof(Instance), (void *)(uintptr_t)(16 * i));
    }
    glBindVertexArray(0);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    return 1;
}

static void draw(void)
{
    if (!count) return;
    glBindFramebuffer(GL_FRAMEBUFFER, target_fbo);
    int rows = wide ? 2 * GPU_VRAM_H : GPU_VRAM_H;
    glViewport(0, 0, GPU_VRAM_W * scale, rows * scale);
    glUseProgram(program); glUniform1i(draw_scale, scale); glUniform1i(draw_rows, rows); glBindTexture(GL_TEXTURE_2D, source); glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, buffer);
    glBufferData(GL_ARRAY_BUFFER, count * sizeof(Instance), pending, GL_STREAM_DRAW);
    glDrawArraysInstanced(GL_TRIANGLE_STRIP, 0, 4, count);
    glBindVertexArray(0); glBindFramebuffer(GL_FRAMEBUFFER, 0);
    count = 0;
}
/* The same rectangle of VRAM (exclusive end) in two surfaces of n and m pixels per console pixel. */
static void blit(GLuint from, int n, GLuint to, int m, int x0, int y0, int x1, int y1)
{
    glBindFramebuffer(GL_READ_FRAMEBUFFER, from); glBindFramebuffer(GL_DRAW_FRAMEBUFFER, to);
    glBlitFramebuffer(x0 * n, y0 * n, x1 * n, y1 * n, x0 * m, y0 * m, x1 * m, y1 * m, GL_COLOR_BUFFER_BIT, GL_NEAREST);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
}
static void copy(void)
{
    draw();
    for (int i = 0; i < 2; i++) {
        Rect *d = &dirty[i];
        if (d->x0 <= d->x1) blit(target_fbo, scale, source_fbo, scale, d->x0, d->y0, d->x1 + 1, d->y1 + 1);
        *d = CLEAN;
    }
}
static int meet(const Rect *a, const Rect *b) { return a->x0 <= b->x1 && a->x1 >= b->x0 && a->y0 <= b->y1 && a->y1 >= b->y0; }
static void spoil(Rect *d, const Rect *r)
{
    if (r->x0 < d->x0) d->x0 = r->x0;
    if (r->y0 < d->y0) d->y0 = r->y0;
    if (r->x1 > d->x1) d->x1 = r->x1;
    if (r->y1 > d->y1) d->y1 = r->y1;
}
static int reads(int x, int y, int w, int h)
{
    if (x + w > GPU_VRAM_W) { x = 0; w = GPU_VRAM_W; }
    return meet(&dirty[0], &(Rect){x, y, x + w - 1, y + h - 1});
}
static int packed(const GpuVertex *v) { return v->r | v->g << 8 | v->b << 16; }
/* A triangle with precise positions: vertices in steps of an output pixel, and 1/z. Returns 0 without area. */
static int precise(Instance *i, const GpuVertex **v, const GpuVertex **v1, const GpuVertex **v2)
{
    const GpuVertex *t[] = {*v, *v1, *v2};
    int x[3], y[3];
    float near = t[0]->precise.z;
    for (int k = 0; k < 3; k++) {
        x[k] = (int)floorf(t[k]->precise.x * scale * STEPS + 0.5f);
        y[k] = (int)floorf(t[k]->precise.y * scale * STEPS + 0.5f);
        if (t[k]->precise.z < near) near = t[k]->precise.z;
    }
    int64_t area = (int64_t)(x[1] - x[0]) * (y[2] - y[0]) - (int64_t)(y[1] - y[0]) * (x[2] - x[0]);
    if (!area) return 0;
    int b = area > 0 ? 1 : 2, c = 3 - b;
    *v1 = t[b]; *v2 = t[c];
    uint32_t w[3];
    for (int k = 0; k < 3; k++) w[k] = smooth ? (uint32_t)(65535 * near / t[k]->precise.z) : 65535;
    GLint v01[] = {x[0], y[0], x[b], y[b]}, last[] = {x[c], y[c], (GLint)(w[0] | w[b] << 16), (GLint)w[c]};
    for (int k = 0; k < 4; k++) { i->v01[k] = v01[k]; i->v2[k] = last[k]; }
    return 1;
}
/* The bounds of the wide copy, in the wide rows. Only for what is drawn on the whole width of a display buffer. */
static int beside(const GpuPrimitive *p, Rect *r, int *extend)
{
    if (!wide || p->area_x0 != 0 || p->area_x1 != 319 || p->y1 >= 480 || p->y0 / 240 != p->y1 / 240) return 0;
    int left = p->left, right = p->right;
    /* A colour over the whole display is a fade, a flash or the background: a rectangle, or the halves of a quad. */
    int whole = left <= 0 && right >= 319 && p->y0 % 240 == 0 && p->y1 % 240 == 239;
    *extend = p->kind != GPU_LINE && !(p->kind == GPU_TRIANGLE && p->v->precise.z > 0) && whole && (p->semi || !p->texture);
    if (*extend) { left = -GPU_GL_BESIDE; right = 319 + GPU_GL_BESIDE; }
    if (left < -GPU_GL_BESIDE) left = -GPU_GL_BESIDE;
    if (right > 319 + GPU_GL_BESIDE) right = 319 + GPU_GL_BESIDE;
    *r = (Rect){left + GPU_GL_BESIDE, p->y0 + WIDE_Y, right + GPU_GL_BESIDE, p->y1 + WIDE_Y};
    int buffer = p->y0 / 240;
    if (buffer != last_buffer || (*extend && !p->semi && p->kind == GPU_RECTANGLE)) covered[last_buffer = buffer].flat = covered[buffer].solid = 0;
    if (!p->semi && p->x0 <= p->x1) {
        double area = (double)(p->x1 - p->x0 + 1) * (p->y1 - p->y0 + 1);
        if (p->kind == GPU_TRIANGLE) area = fmin(area, fabs((double)(p->v[1].x - p->v->x) * (p->v[2].y - p->v->y) - (double)(p->v[1].y - p->v->y) * (p->v[2].x - p->v->x)) / 2);
        if (p->kind == GPU_TRIANGLE && p->v->precise.z > 0) covered[buffer].solid += area;
        else if (p->texture) covered[buffer].flat += area;
    }
    return left <= right;
}
static void primitive(const GpuPrimitive *p)
{
    Rect bounds[2] = {{p->x0, p->y0, p->x1, p->y1}, {0, 0, 0, 0}};
    int extend = 0, has[2] = {p->x0 <= p->x1, beside(p, &bounds[1], &extend)};
    int is_precise = p->kind == GPU_TRIANGLE && p->v->precise.z > 0 && (scale > 1 || smooth);
    Instance shape;
    /* The halves were told apart by their precise positions: in whole pixels they may meet. */
    int join = p->kind == GPU_TRIANGLE && p->v->precise.z > 0 && !is_precise ? GPU_JOIN_NONE : p->join;
    if (p->thin && !is_precise) return;
    const GpuVertex *v = p->v, *v1 = p->kind == GPU_RECTANGLE ? v : v + 1, *v2 = p->kind == GPU_TRIANGLE ? v + 2 : v;
    const GpuTexture *t = p->texture;
    int drawn = !is_precise || precise(&shape, &v, &v1, &v2);
    uint64_t du = p->du < 0 ? -(uint64_t)p->du : (uint64_t)p->du, dv = p->dv < 0 ? -(uint64_t)p->dv : (uint64_t)p->dv;
    int needs = t && (reads(t->tx, t->ty, 64 << t->mode, 256) || (t->mode < 2 && reads(t->cx, t->cy, t->mode ? 256 : 16, 1)));
    if ((p->semi || p->check_mask) && join != GPU_JOIN_SECOND) {
        for (int k = 0; k < 2; k++) {
            Rect r = bounds[k];
            if (join == GPU_JOIN_FIRST) { /* the second half is not checked: ask for both */
                int x = p->corner->x + k * GPU_GL_BESIDE, y = p->corner->y + k * WIDE_Y;
                if (!has[k]) r = (Rect){k * GPU_GL_BESIDE + p->left, p->y0 + k * WIDE_Y, k * GPU_GL_BESIDE + p->right, p->y1 + k * WIDE_Y};
                spoil(&r, &(Rect){x, y, x, y});
            }
            needs |= meet(&dirty[k], &r);
        }
    }
    if (needs) copy(); /* also when only the other half of a quad has area */
    if (!drawn) return;
    Instance next, *i = &next;
    *i = (Instance){{0}, {v->x, v->y, v1->x, v1->y}, {v2->x, v2->y, (GLint)(uint32_t)du, (GLint)(uint32_t)dv},
        {packed(v), packed(v1), packed(v2), (t != NULL) | !!p->gouraud << 1 | !!p->semi << 2 | p->abr << 3 | !!p->dither << 5 |
            p->set_mask << 9 | p->check_mask << 10 | (is_precise ? PRECISE : p->kind) << 11 | p->flip_x << 13 | p->flip_y << 14 |
            (p->du < 0) << 15 | (int)(du >> 32 & 3) << 16 | (p->dv < 0) << 18 | (int)(dv >> 32 & 3) << 19}, {0}};
    if (is_precise) for (int k = 0; k < 4; k++) { i->v01[k] = shape.v01[k]; i->v2[k] = shape.v2[k]; }
    if (t) {
        i->colors[3] |= !!t->raw << 6 | t->mode << 7 | t->tx / 64 << 21 | t->ty / 256 << 25;
        i->uv[0] = (GLint)((uint32_t)(v->u | v->v << 8) | (uint32_t)(v1->u | v1->v << 8) << 16);
        i->uv[1] = v2->u | v2->v << 8;
        i->uv[2] = t->cx | t->cy << 16;
        i->uv[3] = (GLint)((uint32_t)(p->tw_mask_x | p->tw_mask_y << 8) | (uint32_t)(p->tw_off_x | p->tw_off_y << 8) << 16);
    }
    for (int k = 0; k < 2; k++) {
        if (!has[k]) continue;
        if (count == INSTANCES) draw();
        GLint corners[] = {bounds[k].x0, bounds[k].y0, bounds[k].x1, bounds[k].y1};
        for (int j = 0; j < 4; j++) next.bounds[j] = corners[j];
        next.colors[3] |= k << 26;
        if (k && extend && p->kind == GPU_TRIANGLE) {
            GLint *x[] = {&next.v01[0], &next.v01[2], &next.v2[0]};
            for (int j = 0; j < 3; j++) *x[j] += *x[j] <= 0 ? -GPU_GL_BESIDE : *x[j] >= 319 ? GPU_GL_BESIDE : 0;
        }
        pending[count++] = next;
        spoil(&dirty[k], &bounds[k]);
    }
}
/* VRAM changed under a display buffer without a primitive: the same in the wide copy, and black beside it or the colour
 * the whole width was cleared to. */
static void transfer_wide(int x, int y, int w, int h)
{
    if (!wide || x >= 320 || y >= 480) return;
    int right = x + w < 320 ? x + w : 320, bottom = y + h < 480 ? y + h : 480;
    for (int k = 0; k < 2; k++) {
        GLuint to = k ? source_fbo : target_fbo;
        glBindFramebuffer(GL_READ_FRAMEBUFFER, staging_fbo); glBindFramebuffer(GL_DRAW_FRAMEBUFFER, to);
        glBlitFramebuffer(x, y, right, bottom, (x + GPU_GL_BESIDE) * scale, (y + WIDE_Y) * scale, (right + GPU_GL_BESIDE) * scale,
                          (bottom + WIDE_Y) * scale, GL_COLOR_BUFFER_BIT, GL_NEAREST);
        if (x > 0 || right < 320) continue;
        const uint16_t *first = gpu_vram() + y * GPU_VRAM_W;
        int plain = 1;
        for (int j = y; plain && j < bottom; j++) for (int i = 0; i < 320; i++) plain &= gpu_vram()[j * GPU_VRAM_W + i] == *first;
        GLuint colour[4] = {plain ? *first : 0};
        /* What the buffer had is gone. */
        for (int b = 0; b < 2; b++) if (y <= b * 240 && bottom >= (b + 1) * 240) { covered[b].solid = 0; covered[b].flat = plain ? 0 : 320 * 240; }
        glEnable(GL_SCISSOR_TEST);
        for (int side = 0; side < 2; side++) {
            glScissor(side * (320 + GPU_GL_BESIDE) * scale, (y + WIDE_Y) * scale, GPU_GL_BESIDE * scale, (bottom - y) * scale);
            glClearBufferuiv(GL_COLOR, 0, colour);
        }
        glDisable(GL_SCISSOR_TEST);
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

static void transfer(int x, int y, int w, int h)
{
    draw();
    glPixelStorei(GL_UNPACK_ALIGNMENT, 2); glPixelStorei(GL_UNPACK_ROW_LENGTH, GPU_VRAM_W);
    x &= GPU_VRAM_W - 1; y &= GPU_VRAM_H - 1;
    if (w > GPU_VRAM_W) w = GPU_VRAM_W;
    if (h > GPU_VRAM_H) h = GPU_VRAM_H;
    for (int j = 0, rows; j < h; j += rows) {
        int top = (y + j) & (GPU_VRAM_H - 1);
        rows = h - j < GPU_VRAM_H - top ? h - j : GPU_VRAM_H - top;
        for (int i = 0, columns; i < w; i += columns) {
            int left = (x + i) & (GPU_VRAM_W - 1);
            columns = w - i < GPU_VRAM_W - left ? w - i : GPU_VRAM_W - left;
            glBindTexture(GL_TEXTURE_2D, staging);
            glTexSubImage2D(GL_TEXTURE_2D, 0, left, top, columns, rows, GL_RED_INTEGER, GL_UNSIGNED_SHORT,
                            gpu_vram() + top * GPU_VRAM_W + left);
            blit(staging_fbo, 1, target_fbo, scale, left, top, left + columns, top + rows);
            blit(staging_fbo, 1, source_fbo, scale, left, top, left + columns, top + rows);
            transfer_wide(left, top, columns, rows);
        }
    }
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4); glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
}

int gpu_gl_enable(int new_scale, int new_smooth, int new_wide)
{
    static GpuShadow shadow = {primitive, transfer, 0};
    static int broken;
    int before = scale, before_wide = wide;
    scale = broken ? 0 : new_scale; smooth = new_smooth; wide = new_wide;
    if (scale) {
        int rows = wide ? 2 * GPU_VRAM_H : GPU_VRAM_H;
        GLint largest;
        glGetIntegerv(GL_MAX_TEXTURE_SIZE, &largest);
        if (scale > largest / GPU_VRAM_W) scale = largest / GPU_VRAM_W;
        if (!program && !init()) scale = 0;
        if (scale && (scale != before || wide != before_wide) && !(surface(&target, &target_fbo, scale, rows) && surface(&source, &source_fbo, scale, rows))) scale = 0;
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        if (!scale) { broken = 1; fprintf(stderr, "gpu_gl: not available, the software Renderer goes on\n"); }
    }
    precise_enable(scale > 1 || (scale && (smooth || wide)));
    shadow.beside = wide ? GPU_GL_BESIDE : 0;
    gpu_set_shadow(scale ? &shadow : NULL);
    if (!scale) return 0;
    count = 0;
    dirty[0] = dirty[1] = CLEAN;
    memset(covered, 0, sizeof(covered)); last_buffer = -1;
    transfer(0, 0, GPU_VRAM_W, GPU_VRAM_H);
    return scale;
}
int gpu_gl_scale(void) { return scale; }
int gpu_gl_display_wide(int x, int y, int w, int h)
{
    if (!wide || x != 0 || w != 320 || h != 240 || (y != 0 && y != 240)) return 0;
    /* A picture that covers the display has nothing beside it. Menus and fields always have one (docs/port/widescreen.md). */
    if (covered[y / 240].flat >= 0.9 * w * h || covered[y / 240].solid < 0.5 * w * h) return 0;
    gpu_gl_display(0, y + WIDE_Y, w + 2 * GPU_GL_BESIDE, h, 0);
    return 1;
}
void gpu_gl_display(int x, int y, int w, int h, int bar)
{
    draw();
    glViewport(bar * scale, 0, w * scale, h * scale);
    glUseProgram(show_program); glBindTexture(GL_TEXTURE_2D, target);
    glUniform4i(show_area, x, y, w, h); glUniform1i(show_scale, scale); glUniform1i(show_bar, bar * scale);
    glDrawArrays(GL_TRIANGLES, 0, 3);
}
void gpu_gl_read(uint16_t *vram)
{
    GLuint *pixels = malloc(GPU_VRAM_H * GPU_VRAM_W * 16); /* heap: static data must stay below 16 MB (psyq/crt.c) */
    if (!pixels) abort();
    draw();
    blit(target_fbo, scale, staging_fbo, 1, 0, 0, GPU_VRAM_W, GPU_VRAM_H);
    glBindFramebuffer(GL_FRAMEBUFFER, staging_fbo);
    glReadPixels(0, 0, GPU_VRAM_W, GPU_VRAM_H, GL_RGBA_INTEGER, GL_UNSIGNED_INT, pixels);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    for (int i = 0; i < GPU_VRAM_W * GPU_VRAM_H; i++) vram[i] = (uint16_t)pixels[4 * i];
    free(pixels);
}
