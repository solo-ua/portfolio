/*
 * Singularity: a black hole in the style of Interstellar's Gargantua, ray traced live.
 * No libraries. Units: Schwarzschild radius = 1, speed of light = 1.
 *
 * Physical
 *  - Light paths: the exact null geodesic equation u'' = 3/2 u^2 - u (u = 1/r).
 *  - The fall: the camera is released from rest and follows a radial geodesic.
 *    Its view includes the aberration of that motion and stays valid inside the horizon.
 *  - The disk: a glowing volume with real thickness, turning at Keplerian speed.
 * Art directed, as in the film
 *  - No Doppler dimming of one side, warm film colour, bloom, and playback speed.
 */
(function () {
    'use strict';

    const VERT = `#version 300 es
in vec2 a; out vec2 vUv; void main(){ vUv = a*.5 + .5; gl_Position = vec4(a, 0., 1.); }`;

    const SCENE = `#version 300 es
precision highp float;
uniform vec2 uRes, uShift, uJit;
uniform vec3 uPos;
uniform mat3 uCam;
uniform float uE, uW, uFocal, uDither;
uniform vec3 uFlow;              // two texture clocks and their blend
uniform vec2 uSeed;
uniform sampler2D uNoise;
out vec4 outColor;

const float PI = 3.14159265;
const float R_IN = 2.55, R_OUT = 11.5;
const float SLAB = .06;          // half thickness of the disk, as a slope

float tex(vec2 p, float lod){ return textureLod(uNoise, p, lod).r; }

float streaks(float r, float psi, float q, float t, float seed, float lod){
    float a = (psi + sqrt(.5/(r*r*r)) * t) / (2.*PI);
    float fine  = tex(vec2(r*.8 + seed + q*1.5, a*2.), lod);
    float broad = tex(vec2(r*.11 + seed*1.7, a*3. + r*.04 + q*2.), max(lod - 2., 0.));
    return fine*.6 + broad*.4;
}

// rgb: emitted light, a: density
vec4 gas(float r, float psi, float q, float lod){
    float n = mix(streaks(r, psi, q, uFlow.x, uSeed.x, lod),
                  streaks(r, psi, q, uFlow.y, uSeed.y, lod), uFlow.z);
    n = smoothstep(.27, .73, n);
    float edge = smoothstep(R_IN, R_IN + .55, r) * (1. - smoothstep(R_OUT*.42, R_OUT, r));
    float thick = .017 + .011*n;
    float density = edge * exp(-q*q/(thick*thick)) * mix(.04, 1.5, n*n);
    float heat = pow(R_IN / r, 1.35);
    vec3 c = mix(vec3(1., .43, .15), vec3(1., .74, .46), smoothstep(.12, .5, heat));
    c = mix(c, vec3(1., .91, .78), smoothstep(.42, .95, heat));
    c *= 1. + .55*smoothstep(5.5, R_IN, r);        // hotter towards the horizon
    return vec4(c * (.16 + 3.1*heat) * mix(.2, 1.3, n*n), density);
}

vec3 hash3(vec3 p){
    p = fract(p * vec3(.1031, .1030, .0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

vec3 starLayer(vec3 d, float scale, float cut, float size){
    vec3 cell = floor(d*scale);
    vec3 h = hash3(cell + 100.);
    vec3 s = normalize(cell + .3 + .4*h);
    float x = length(d - s)*scale/size;
    vec3 tint = mix(vec3(1., .74, .52), vec3(.7, .83, 1.), h.z);
    return tint * step(cut, h.x) * exp(-x*x) * (.12 + 2.6*h.y*h.y*h.y*h.y);
}

vec3 sky(vec3 d, float g){
    vec3 col = starLayer(d, 46., .86, .03)*1.7 + starLayer(d.zxy, 110., .8, .062)*.6;
    float lat = dot(d, normalize(vec3(.32, .84, .44)));
    float band = exp(-lat*lat*13.);
    float cloud = tex(d.xz*.42 + d.y*.23, 1.)*.6 + tex(d.zy*1.1 + .3, 1.)*.4;
    float lane = smoothstep(.62, .35, tex(d.xy*.8 + d.z*.5, 1.) + abs(lat)*.6);
    vec3 milk = mix(vec3(.10, .052, .032), vec3(.075, .085, .125), smoothstep(.35, .7, cloud));
    col += milk * band * smoothstep(.22, .85, cloud) * (1. - .7*lane);
    return col * clamp(g*g*g, 0., 5.);
}

void main(){
    vec2 px = gl_FragCoord.xy + uJit;
    vec2 uv = (px*2. - uRes)/uRes.y - uShift;
    vec3 d = uCam * normalize(vec3(uv, uFocal));

    // Orbit plane basis, and the ray converted from the falling observer's frame.
    float r0 = length(uPos);
    vec3 er = uPos/r0;
    float dr = dot(d, er);
    vec3 tv = d - dr*er;
    float dt = max(length(tv), 1e-4);
    vec3 et = tv/dt;
    float vr = uE*dr + uW;
    float energy = uE + uW*dr;

    // Light that circles the hole piles up at one impact parameter, sqrt(27)/2.
    // It is thinner than a pixel, so it is drawn at pixel width instead of sampled.
    float b = r0*dt/max(energy, .05);
    float bw = fwidth(b)*1.2 + 1e-5;
    float ring = vr < 0. && energy > 0. ? exp(-pow((b - 2.6)/bw, 2.))*smoothstep(2., 3.5, r0) : 0.;

    float u = 1./r0, du = -vr/(dt*r0), phi = 0.;
    float A = length(vec2(er.y, et.y)), phi0 = atan(et.y, er.y);
    float q = er.y;
    float dither = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uDither);

    float grid = min(.016/max(A, .01), .04), coarse = min(.03/max(A, .01), .04);

    vec3 col = vec3(0.);
    float through = 1.;
    bool escaped = false, clear = false;
    int order = 0;

    // Inside the horizon, rays of negative energy never came from our universe: black.
    for (int i = 0; i < 90 && energy > 0.; i++){
        float h = u > .2 ? .075 : .12;
        float acc = 1.5*u*u - u;
        float un = u + h*du + .5*h*h*acc;
        float dun = du + .5*h*(acc + 1.5*un*un - un);
        float qn = A*cos(phi + h - phi0);

        if (!clear && min(q, qn) < SLAB && max(q, qn) > -SLAB && max(u, un) > 1./R_OUT && min(u, un) < 1./R_IN){
            float dq = qn - q; dq = abs(dq) < 1e-5 ? 1e-5 : dq;
            float ta = (SLAB - q)/dq, tb = (-SLAB - q)/dq;
            float lo = clamp(min(ta, tb), 0., 1.), hi = clamp(max(ta, tb), 0., 1.);
            // Samples sit on one even grid along the whole ray, so step edges leave no seams.
            float end = phi + hi*h, f = (ceil((phi + lo*h)/grid - dither) + dither)*grid;
            for (int j = 0; j < 9 && f < end; j++, f += grid){
                float s = (f - phi)/h, s2 = s*s, s3 = s2*s;
                float uc = (2.*s3-3.*s2+1.)*u + (s3-2.*s2+s)*h*du + (3.*s2-2.*s3)*un + (s3-s2)*h*dun;
                if (uc < 1./R_OUT || uc > 1./R_IN) continue;
                float rc = 1./uc, slope = mix(du, dun, s)/uc;
                vec3 dir = cos(f)*er + sin(f)*et;
                float len = rc*grid*sqrt(1. + slope*slope);
                float dist = length(dir*rc - uPos);
                float lod = clamp(log2(256.*.8*2.*dist/(uFocal*uRes.y)) - .5 + 2.2*smoothstep(1.9, 3.4, f), 0., 5.);
                vec4 k = gas(rc, atan(dir.z, dir.x), dir.y, lod);
                float a = 1. - exp(-k.a*len*5.5);
                col += through*a*k.rgb;
                through *= 1. - a;
            }
            if (through < .01) break;
        }
        if (q*qn < 0.) order++;
        if (order > 0 && abs(qn) > SLAB) grid = coarse;
        // Past the second crossing the disk adds nothing visible, but the sky beyond still shows.
        if (order > 1 && abs(qn) > SLAB) clear = true;
        if (un <= 0.){ phi += h*u/(u - un); escaped = true; break; }
        if (un > 1. && dun > 0.) break;
        u = un; du = dun; q = qn; phi += h;
    }
    if (escaped) col += through*sky(cos(phi)*er + sin(phi)*et, 1./max(energy, .05));
    col += through*ring*vec3(3.6, 3., 2.3);
    outColor = vec4(min(col, 60.), 1.);
}`;

    const DOWN = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uPx; in vec2 vUv; out vec4 o;
void main(){
    o = (texture(uTex, vUv + uPx*vec2(-1.,-1.)) + texture(uTex, vUv + uPx*vec2(1.,-1.))
       + texture(uTex, vUv + uPx*vec2(-1.,1.)) + texture(uTex, vUv + uPx))*.25;
}`;
    const UP = `#version 300 es
precision mediump float;
uniform sampler2D uTex; uniform vec2 uPx; in vec2 vUv; out vec4 o;
void main(){
    vec4 s = texture(uTex, vUv)*4.;
    s += (texture(uTex, vUv+uPx*vec2(1.,0.)) + texture(uTex, vUv-uPx*vec2(1.,0.))
        + texture(uTex, vUv+uPx*vec2(0.,1.)) + texture(uTex, vUv-uPx*vec2(0.,1.)))*2.;
    s += texture(uTex, vUv+uPx) + texture(uTex, vUv-uPx)
       + texture(uTex, vUv+uPx*vec2(1.,-1.)) + texture(uTex, vUv+uPx*vec2(-1.,1.));
    o = s/16.;
}`;
    const FINAL = `#version 300 es
precision highp float;
uniform sampler2D uTex, uBloom; uniform float uExp; in vec2 vUv; out vec4 o;
vec3 squash(vec3 c){ return c/(1. + max(c.r, max(c.g, c.b))); }
// The disk's sampling dither repeats every 3 pixels. Averaging 3x3 removes it;
// neighbours that differ a lot (stars, the ring) are left out, so edges stay sharp.
vec3 smoothed(){
    ivec2 p = ivec2(gl_FragCoord.xy), top = textureSize(uTex, 0) - 1;
    vec3 mid = squash(texelFetch(uTex, p, 0).rgb), sum = vec3(0.);
    float total = 0.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
        vec3 s = squash(texelFetch(uTex, clamp(p + ivec2(x, y), ivec2(0), top), 0).rgb);
        vec3 e = s - mid;
        float w = exp(-dot(e, e)*90.);
        sum += s*w; total += w;
    }
    sum /= total;
    return sum/max(1. - max(sum.r, max(sum.g, sum.b)), .01);
}
void main(){
    vec3 c = smoothed() + texture(uBloom, vUv).rgb*vec3(.15, .115, .085);
    vec2 v = vUv - .5;
    c *= uExp*(1. - .55*dot(v, v));
    c = (c*(2.51*c + .03))/(c*(2.43*c + .59) + .14);
    c = pow(clamp(c, 0., 1.), vec3(.4545));
    // Colour grade: teal in the shadows, gold in the highlights, a little more contrast.
    float l = dot(c, vec3(.2126, .7152, .0722));
    c = mix(vec3(l), c, 1.02);
    c *= mix(vec3(.80, 1.0, 1.10), vec3(1.02, 1., .975), smoothstep(.04, .5, l));
    c = mix(c, c*c*(3. - 2.*c), .28);
    c += vec3(.0, .008, .014)*(1. - smoothstep(0., .25, l));
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)))*43758.5) - .5)/200.;
    o = vec4(c, 1.);
}`;

    // Tileable fractal noise, built once on the CPU so the shader only does lookups.
    function noiseData(size) {
        const out = new Float32Array(size * size);
        let amp = 1, seed = 7;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let f = 4; f <= 64; f *= 2) {
            const lattice = Float32Array.from({ length: f * f }, rnd);
            const step = f / size;
            for (let y = 0; y < size; y++) {
                const fy = y * step, y0 = fy | 0, y1 = (y0 + 1) % f;
                let ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
                for (let x = 0; x < size; x++) {
                    const fx = x * step, x0 = fx | 0, x1 = (x0 + 1) % f;
                    let tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
                    const a = lattice[y0 * f + x0], b = lattice[y0 * f + x1];
                    const c = lattice[y1 * f + x0], d = lattice[y1 * f + x1];
                    out[y * size + x] += amp * (a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty);
                }
            }
            amp *= 0.62;
        }
        let lo = Infinity, hi = -Infinity;
        for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
        return Uint8Array.from(out, v => 255 * (v - lo) / (hi - lo));
    }

    const LEVELS = 6;

    /* Resolves to a renderer, or null when the device should get the still image. */
    window.createSingularity = async function (canvas, opts) {
        const gl = canvas.getContext('webgl2', {
            alpha: false, antialias: false, depth: false, stencil: false,
            powerPreference: 'high-performance',
            failIfMajorPerformanceCaveat: !opts.force
        });
        if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
        if (!opts.force && /swiftshader|llvmpipe|software|basic render/i.test(gpu)) return null;

        const compile = (type, src) => {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            return s;
        };
        const programs = [SCENE, DOWN, UP, FINAL].map(src => {
            const p = gl.createProgram(), fs = compile(gl.FRAGMENT_SHADER, src);
            gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
            gl.attachShader(p, fs);
            gl.bindAttribLocation(p, 0, 'a');
            gl.linkProgram(p);
            return { p, fs, u: {} };
        });

        // Let the driver compile in the background so the page stays responsive.
        const par = gl.getExtension('KHR_parallel_shader_compile');
        if (par) {
            while (!gl.isContextLost() && programs.some(x => !gl.getProgramParameter(x.p, par.COMPLETION_STATUS_KHR))) {
                await new Promise(r => setTimeout(r, 16));
            }
        }
        for (const x of programs) {
            if (!gl.getProgramParameter(x.p, gl.LINK_STATUS)) {
                console.warn('Black hole shader unavailable:', gl.getProgramInfoLog(x.p), gl.getShaderInfoLog(x.fs));
                return null;
            }
            for (let i = gl.getProgramParameter(x.p, gl.ACTIVE_UNIFORMS); i--;) {
                const n = gl.getActiveUniform(x.p, i).name;
                x.u[n] = gl.getUniformLocation(x.p, n);
            }
        }
        const [scene, down, up, final] = programs;

        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

        const noise = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, noise);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, noiseData(256));
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

        let targets = [], fresh = true, frame = 0;
        function target(w, h) {
            const tex = gl.createTexture(), fbo = gl.createFramebuffer();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
                [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            return { tex, fbo, w, h };
        }
        function pass(prog, src, dst) {
            gl.useProgram(prog.p);
            gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fbo : null);
            gl.viewport(0, 0, dst ? dst.w : canvas.width, dst ? dst.h : canvas.height);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, src.tex);
            if (prog.u.uPx) gl.uniform2f(prog.u.uPx, 1 / src.w, 1 / src.h);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        const CYCLE = 60;
        const seedOf = n => (Math.sin(n * 91.7) * 43758.5) % 1;
        const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

        return {
            gpu,
            lost: () => gl.isContextLost(),
            resize(maxPixels) {
                const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
                const k = Math.min(dpr, Math.sqrt(maxPixels / (w * h)));
                const W = Math.max(64, Math.round(w * k)), H = Math.max(64, Math.round(h * k));
                if (canvas.width === W && canvas.height === H && targets.length) return;
                canvas.width = W; canvas.height = H;
                targets.forEach(t => { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); });
                targets = [target(W, H)];
                for (let i = 1; i <= LEVELS; i++) targets.push(target(Math.max(2, W >> i), Math.max(2, H >> i)));
                fresh = true;
            },
            /* v: r, az, inc (radians), roll, shift [x, y], focal, r0 (release radius), time,
               exposure, blend (share of the new frame; lower is smoother) */
            draw(v) {
                const W = canvas.width, H = canvas.height, aspect = W / H;
                const ci = Math.cos(v.inc), si = Math.sin(v.inc), ca = Math.cos(v.az), sa = Math.sin(v.az);
                const out = [ci * sa, si, ci * ca];
                const right = [ca, 0, -sa], lift = [-si * sa, ci, -si * ca];
                const cr = Math.cos(v.roll), sr = Math.sin(v.roll);
                const R = right.map((x, i) => cr * x + sr * lift[i]);
                const Q = lift.map((x, i) => cr * x - sr * right[i]);
                const p1 = v.time / CYCLE, p2 = p1 + 0.5;
                const f1 = p1 - Math.floor(p1), f2 = p2 - Math.floor(p2);
                frame = (frame + 1) % 64;

                const u = scene.u;
                gl.useProgram(scene.p);
                gl.bindFramebuffer(gl.FRAMEBUFFER, targets[0].fbo);
                gl.viewport(0, 0, W, H);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, noise);
                gl.uniform2f(u.uRes, W, H);
                gl.uniform2f(u.uJit, halton(frame + 1, 2) - 0.5, halton(frame + 1, 3) - 0.5);
                gl.uniform1f(u.uDither, (frame * 0.61803399) % 1);
                gl.uniform2f(u.uShift, v.shift[0] * Math.min(aspect, 1.9), v.shift[1]);
                gl.uniform3f(u.uPos, out[0] * v.r, out[1] * v.r, out[2] * v.r);
                gl.uniformMatrix3fv(u.uCam, false, [...R, ...Q, ...out.map(x => -x)]);
                gl.uniform1f(u.uE, Math.sqrt(1 - 1 / v.r0));
                gl.uniform1f(u.uW, Math.sqrt(Math.max(0, 1 / v.r - 1 / v.r0)));
                gl.uniform1f(u.uFocal, v.focal * Math.min(1, 0.32 + aspect * 0.42));
                gl.uniform3f(u.uFlow, (f1 - 0.5) * CYCLE, (f2 - 0.5) * CYCLE, Math.abs(1 - 2 * f1));
                gl.uniform2f(u.uSeed, seedOf(Math.floor(p1)), seedOf(Math.floor(p2) + 0.37));
                gl.enable(gl.BLEND);
                gl.blendColor(0, 0, 0, fresh ? 1 : v.blend);
                gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.disable(gl.BLEND);
                fresh = false;

                for (let i = 1; i <= LEVELS; i++) pass(down, targets[i - 1], targets[i]);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.ONE, gl.ONE);
                for (let i = LEVELS; i > 1; i--) pass(up, targets[i], targets[i - 1]);
                gl.disable(gl.BLEND);

                gl.useProgram(final.p);
                gl.uniform1f(final.u.uExp, v.exposure);
                gl.uniform1i(final.u.uBloom, 1);
                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D, targets[1].tex);
                pass(final, targets[0], null);
            }
        };
    };
})();
